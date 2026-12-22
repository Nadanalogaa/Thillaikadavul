const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const dotenv = require('dotenv');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const path = require('path');
const multer = require('multer');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');

// Load environment variables
dotenv.config();

// Safely turn a DB value (JSON string, plain string, array, or null) into an array.
// Never throws — a single malformed row must not 500 an entire list (e.g. /api/users)
// or block a login. Falls back to comma-splitting non-JSON strings like
// "Bharatham, Carnatic music".
const safeJsonArray = (value) => {
    if (Array.isArray(value)) return value;
    if (value === null || value === undefined || value === '') return [];
    if (typeof value !== 'string') return [];
    const trimmed = value.trim();
    if (trimmed === '') return [];
    try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {
        // A Postgres array literal ({"Drawing","Western dance"}) — what the
        // website's Edit Student wrote before the user update serialised lists.
        if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
            const inner = trimmed.slice(1, -1);
            const items = [];
            const re = /"((?:[^"\\]|\\.)*)"|([^,]+)/g;
            let m;
            while ((m = re.exec(inner)) !== null) {
                const v = m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2].trim();
                if (v) items.push(v);
            }
            return items;
        }
        return trimmed.split(',').map((s) => s.trim()).filter(Boolean);
    }
};

// --- Firebase Admin SDK Initialization ---
let firebaseAdmin = null;
let firebaseMessaging = null;
try {
    firebaseAdmin = require('firebase-admin');

    // Check if Firebase service account credentials exist
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
        firebaseAdmin.initializeApp({
            credential: firebaseAdmin.credential.cert(serviceAccount),
        });
        firebaseMessaging = firebaseAdmin.messaging();
        console.log('[Firebase] Admin SDK initialized successfully');
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        // Use default credentials file
        firebaseAdmin.initializeApp({
            credential: firebaseAdmin.credential.applicationDefault(),
        });
        firebaseMessaging = firebaseAdmin.messaging();
        console.log('[Firebase] Admin SDK initialized with default credentials');
    } else {
        console.log('[Firebase] No credentials found - push notifications will be disabled');
        console.log('[Firebase] Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS to enable push notifications');
    }
} catch (error) {
    console.error('[Firebase] Failed to initialize:', error.message);
    console.log('[Firebase] Push notifications will be disabled');
}

// --- File Upload Configuration ---
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const ICONS_DIR = path.join(UPLOADS_DIR, 'icons');
const PAYMENTS_DIR = path.join(UPLOADS_DIR, 'payments');

// Ensure upload directories exist
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(ICONS_DIR)) fs.mkdirSync(ICONS_DIR, { recursive: true });
if (!fs.existsSync(PAYMENTS_DIR)) fs.mkdirSync(PAYMENTS_DIR, { recursive: true });

// Configure multer for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, ICONS_DIR);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueName = `${uuidv4()}${ext}`;
        cb(null, uniqueName);
    }
});

const fileFilter = (req, file, cb) => {
    // Allow SVG, PNG, JPG files
    const allowedTypes = ['image/svg+xml', 'image/png', 'image/jpeg', 'image/jpg'];
    const allowedExts = ['.svg', '.png', '.jpg', '.jpeg'];
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedTypes.includes(file.mimetype) || allowedExts.includes(ext)) {
        cb(null, true);
    } else {
        cb(new Error('Only SVG, PNG, and JPG files are allowed'), false);
    }
};

const upload = multer({
    storage,
    fileFilter,
    limits: { fileSize: 2 * 1024 * 1024 } // 2MB max
});

const paymentProofStorage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, PAYMENTS_DIR);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const uniqueName = `${uuidv4()}${ext}`;
        cb(null, uniqueName);
    }
});

const uploadPaymentProof = multer({
    storage: paymentProofStorage,
    fileFilter,
    limits: { fileSize: 5 * 1024 * 1024 } // 5MB max
});

// Study materials (Admin -> Book materials): PDFs and images, up to 20 MB.
// Expense bills / receipts (Admin -> Expenses): PDF or image, up to 10 MB.
const EXPENSES_DIR = path.join(UPLOADS_DIR, 'expenses');
if (!fs.existsSync(EXPENSES_DIR)) fs.mkdirSync(EXPENSES_DIR, { recursive: true });
const uploadExpenseDoc = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, EXPENSES_DIR),
        filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname).toLowerCase()}`),
    }),
    fileFilter: (req, file, cb) => {
        const ok = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic'].includes(path.extname(file.originalname).toLowerCase());
        cb(ok ? null : new Error('Only PDF or image files are allowed'), ok);
    },
    limits: { fileSize: 10 * 1024 * 1024 },
});

const MATERIALS_DIR = path.join(UPLOADS_DIR, 'materials');
if (!fs.existsSync(MATERIALS_DIR)) fs.mkdirSync(MATERIALS_DIR, { recursive: true });
const uploadMaterial = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => cb(null, MATERIALS_DIR),
        filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname).toLowerCase()}`),
    }),
    fileFilter: (req, file, cb) => {
        const ok = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(file.originalname).toLowerCase());
        cb(ok ? null : new Error('Only PDF or image files are allowed'), ok);
    },
    limits: { fileSize: 20 * 1024 * 1024 },
});

const PORT = process.env.PORT || 3000;

// --- Main application startup ---
async function startServer() {
    console.log(`[Server] Node environment (NODE_ENV): ${process.env.NODE_ENV || 'not set (defaults to development)'}`);

    // --- PostgreSQL Connection ---
    let dbConfig;
    if (process.env.DATABASE_URL) {
        dbConfig = {
            connectionString: process.env.DATABASE_URL,
            ssl: false  // No SSL for local PostgreSQL
        };
    } else {
        console.error('[DB] DATABASE_URL environment variable is not set!');
        process.exit(1);
    }
    
    const pool = new Pool(dbConfig);
    
    try {
        await pool.query('SELECT NOW()');
        console.log('[DB] PostgreSQL connected successfully.');
    } catch (err) {
        console.error('[DB] PostgreSQL connection error:', err);
        process.exit(1);
    }

    // --- Auto Schema Migration ---
    const autoMigrateSchema = async () => {
        // Use a SINGLE client for entire migration to ensure consistency
        const client = await pool.connect();

        try {
            console.log('[DB] Running auto schema migration...');
            // A damaged catalog index can make a single DDL statement loop forever
            // (2026-09-19: CREATE TABLE grades never returned, so the app never
            // started). Cap each migration statement so a bad one fails and startup
            // continues.
            await client.query("SET statement_timeout = '20s'");

            // Check current schema and show actual users table columns
            const schemaCheck = await client.query('SELECT current_schema()');
            console.log('[DB] Current schema:', schemaCheck.rows[0].current_schema);

            // Check if users is a table or view
            const tableType = await client.query(`
                SELECT table_type FROM information_schema.tables
                WHERE table_name = 'users' AND table_schema = current_schema()
            `);
            console.log('[DB] users is a:', tableType.rows[0]?.table_type || 'NOT FOUND');

            // Get columns using pg_catalog (more reliable than information_schema)
            const directColumns = await client.query(`
                SELECT a.attname as column_name
                FROM pg_catalog.pg_attribute a
                JOIN pg_catalog.pg_class c ON a.attrelid = c.oid
                JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid
                WHERE c.relname = 'users' AND n.nspname = current_schema()
                AND a.attnum > 0 AND NOT a.attisdropped
                ORDER BY a.attnum
            `);
            console.log('[DB] Direct pg_catalog columns:', directColumns.rows.map(r => r.column_name).join(', '));

            const addColumn = async (table, column, definition) => {
                try {
                    // Use IF NOT EXISTS - PostgreSQL's native solution (9.6+)
                    await client.query(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${definition}`);
                    console.log(`[DB] ✓ Ensured ${table}.${column} exists`);
                    return true;
                } catch (error) {
                    console.error(`[DB] ✗ Failed to add ${table}.${column}:`, error.message);
                    return false;
                }
            };

        let successCount = 0;
        let failCount = 0;

        // Recreate core tables if they are missing (2026-09-19: batches, fee_structures,
        // demo_bookings and invoices were dropped on prod while Postgres was reachable
        // from the internet). Definitions follow correct-schema.cjs, the prod lineage;
        // later columns are added by the addColumn/ALTER steps below. Creates EMPTY
        // tables only — the data itself has to come from a backup.
        try {
            const idType = await client.query(`
                SELECT data_type FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'id'`);
            const userIdType = idType.rows[0]?.data_type === 'uuid' ? 'UUID' : 'INTEGER';
            const coreTables = {
                batches: `
                    CREATE TABLE IF NOT EXISTS batches (
                        id SERIAL PRIMARY KEY,
                        batch_name VARCHAR(255) NOT NULL,
                        course_id INTEGER,
                        teacher_id ${userIdType},
                        schedule TEXT,
                        start_date DATE,
                        end_date DATE,
                        max_students INTEGER,
                        student_ids ${userIdType}[],
                        mode VARCHAR(50) DEFAULT 'Hybrid',
                        days TEXT[] DEFAULT ARRAY[]::TEXT[],
                        start_time TIME,
                        end_time TIME,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )`,
                fee_structures: `
                    CREATE TABLE IF NOT EXISTS fee_structures (
                        id SERIAL PRIMARY KEY,
                        course_id INTEGER,
                        mode VARCHAR(50),
                        monthly_fee DECIMAL(10,2),
                        quarterly_fee DECIMAL(10,2),
                        half_yearly_fee DECIMAL(10,2),
                        annual_fee DECIMAL(10,2),
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )`,
                demo_bookings: `
                    CREATE TABLE IF NOT EXISTS demo_bookings (
                        id SERIAL PRIMARY KEY,
                        student_name VARCHAR(255),
                        parent_name VARCHAR(255),
                        email VARCHAR(255),
                        phone VARCHAR(50),
                        course VARCHAR(255),
                        preferred_date VARCHAR(50),
                        preferred_time VARCHAR(50),
                        location VARCHAR(255),
                        notes TEXT,
                        status VARCHAR(50) DEFAULT 'pending',
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )`,
                invoices: `
                    CREATE TABLE IF NOT EXISTS invoices (
                        id SERIAL PRIMARY KEY,
                        student_id ${userIdType},
                        fee_structure_id INTEGER,
                        course_name VARCHAR(255),
                        amount DECIMAL(10,2) NOT NULL,
                        currency VARCHAR(10) DEFAULT 'INR',
                        issue_date DATE,
                        due_date DATE,
                        billing_period VARCHAR(100),
                        status VARCHAR(50) DEFAULT 'pending',
                        payment_details JSONB,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )`,
            };
            for (const [table, ddl] of Object.entries(coreTables)) {
                const exists = await client.query('SELECT to_regclass($1) AS t', [table]);
                if (!exists.rows[0].t) {
                    await client.query(ddl);
                    console.warn(`[DB] ⚠ Table ${table} was MISSING — recreated empty. Restore its data from a backup.`);
                }
            }
        } catch (error) {
            console.error('[DB] ✗ Failed to recreate missing core tables:', error.message);
        }

        // Fix users table
        if (await addColumn('users', 'is_deleted', 'BOOLEAN DEFAULT false')) successCount++; else failCount++;
        if (await addColumn('users', 'class_preference', "VARCHAR(20) DEFAULT 'Hybrid'")) successCount++; else failCount++;
        if (await addColumn('users', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('users', 'user_id', 'VARCHAR(20) UNIQUE')) successCount++; else failCount++;
        if (await addColumn('users', 'is_super_admin', 'BOOLEAN DEFAULT false')) successCount++; else failCount++;
        if (await addColumn('users', 'preferred_location_id', 'INTEGER REFERENCES locations(id)')) successCount++; else failCount++;

        // Ensure primary admin is super admin
        await client.query(`UPDATE users SET is_super_admin = true WHERE email = 'admin@nadanaloga.com'`);
        console.log('[DB] ✓ Ensured admin@nadanaloga.com is super admin');

        // IMMEDIATE CHECK: Verify updated_at was actually added
        console.log('[DB] IMMEDIATE CHECK after adding users.updated_at:');
        const immediateCheck = await client.query(`
            SELECT a.attname as column_name
            FROM pg_catalog.pg_attribute a
            JOIN pg_catalog.pg_class c ON a.attrelid = c.oid
            JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid
            WHERE c.relname = 'users' AND n.nspname = current_schema()
            AND a.attname = 'updated_at'
            AND a.attnum > 0 AND NOT a.attisdropped
        `);
        console.log('[DB] Found updated_at:', immediateCheck.rows.length > 0 ? 'YES' : 'NO');
        if (immediateCheck.rows.length === 0) {
            console.log('[DB] ⚠️ WARNING: ALTER TABLE succeeded but column not in catalog!');
            console.log('[DB] Attempting manual check with \\d users equivalent:');
            const describeTable = await client.query(`
                SELECT column_name, data_type, column_default
                FROM information_schema.columns
                WHERE table_name = 'users' AND column_name = 'updated_at'
            `);
            console.log('[DB] information_schema result:', describeTable.rows);
        }

        // Fix events table
        if (await addColumn('events', 'is_active', 'BOOLEAN DEFAULT true')) successCount++; else failCount++;
        if (await addColumn('events', 'is_public', 'BOOLEAN DEFAULT false')) successCount++; else failCount++;
        if (await addColumn('events', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('events', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;

        // Fix grade_exams table
        if (await addColumn('grade_exams', 'exam_date', 'DATE')) successCount++; else failCount++;
        if (await addColumn('grade_exams', 'exam_time', 'TIME')) successCount++; else failCount++;
        if (await addColumn('grade_exams', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('grade_exams', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;

        // Fix locations table
        if (await addColumn('locations', 'is_active', 'BOOLEAN DEFAULT true')) successCount++; else failCount++;
        if (await addColumn('locations', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('locations', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;

        // Add location_id to batches (link batches to branches)
        if (await addColumn('batches', 'location_id', 'INTEGER REFERENCES locations(id)')) successCount++; else failCount++;

        // Add timestamps to other tables
        if (await addColumn('batches', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('batches', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('batches', 'studio', 'VARCHAR(100)')) successCount++; else failCount++;
        if (await addColumn('batches', 'time_slots', 'JSONB DEFAULT \'[]\'')) successCount++; else failCount++;
        if (await addColumn('courses', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('courses', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('fee_structures', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('fee_structures', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('fee_structures', 'grade', 'VARCHAR(100)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        // The admin status update writes these; they were missing on prod, so Confirm/Complete/Cancel 500'd.
        if (await addColumn('demo_bookings', 'scheduled_date', 'VARCHAR(50)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'scheduled_time', 'VARCHAR(50)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'assigned_teacher', 'VARCHAR(255)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'country', 'VARCHAR(100)')) successCount++; else failCount++;
        // When an admin sent the one-tap WhatsApp acknowledgement / confirmation.
        if (await addColumn('demo_bookings', 'ack_whatsapp_at', 'TIMESTAMPTZ')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'confirm_whatsapp_at', 'TIMESTAMPTZ')) successCount++; else failCount++;
        // Where each enquiry came from (Google Ads, Instagram, search…) and its first page.
        if (await addColumn('demo_bookings', 'lead_source', 'VARCHAR(60)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'lead_detail', 'VARCHAR(200)')) successCount++; else failCount++;
        if (await addColumn('demo_bookings', 'landing_page', 'VARCHAR(120)')) successCount++; else failCount++;
        // The academy's owners open on the simple Owner view (set in the database).
        if (await addColumn('users', 'is_owner', 'BOOLEAN DEFAULT false')) successCount++; else failCount++;
        if (await addColumn('book_materials', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('book_materials', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('notices', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('notices', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('invoices', 'created_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('invoices', 'updated_at', 'TIMESTAMP DEFAULT NOW()')) successCount++; else failCount++;
        if (await addColumn('invoices', 'last_reminder_date', 'DATE')) successCount++; else failCount++;

            // Create user_fcm_tokens table if not exists
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS user_fcm_tokens (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        fcm_token TEXT NOT NULL,
                        device_type VARCHAR(20),
                        is_active BOOLEAN DEFAULT true,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        UNIQUE(user_id, fcm_token)
                    )
                `);
                // Which app build the device runs, so an "update available"
                // push only goes to phones that are behind.
                await client.query('ALTER TABLE user_fcm_tokens ADD COLUMN IF NOT EXISTS app_build INTEGER');
                console.log('[DB] ✓ Ensured user_fcm_tokens table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create user_fcm_tokens table:', error.message);
            }

            // Grade-based fees: a Grade belongs to a Course and carries the fee.
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS grades (
                        id SERIAL PRIMARY KEY,
                        course_id INTEGER,
                        name VARCHAR(100) NOT NULL,
                        monthly_fee NUMERIC DEFAULT 0,
                        currency VARCHAR(10) DEFAULT 'INR',
                        is_active BOOLEAN DEFAULT true,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured grades table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create grades table:', error.message);
            }

            // Which grade a student holds in each course they study (one per course).
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS student_course_grades (
                        id SERIAL PRIMARY KEY,
                        student_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        course_id INTEGER,
                        grade_id INTEGER,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW(),
                        UNIQUE(student_id, course_id)
                    )
                `);
                console.log('[DB] ✓ Ensured student_course_grades table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create student_course_grades table:', error.message);
            }

            // Per-student discounts (course-level or batch-level, percentage).
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS student_discounts (
                        id SERIAL PRIMARY KEY,
                        student_id INTEGER NOT NULL,
                        discount_type TEXT NOT NULL CHECK (discount_type IN ('course', 'batch')),
                        course_id INTEGER,
                        batch_id INTEGER,
                        discount_percentage DECIMAL(5,2) NOT NULL CHECK (discount_percentage >= 0 AND discount_percentage <= 100),
                        reason TEXT,
                        is_active BOOLEAN DEFAULT TRUE,
                        created_at TIMESTAMP DEFAULT NOW(),
                        updated_at TIMESTAMP DEFAULT NOW(),
                        CONSTRAINT course_required CHECK (course_id IS NOT NULL),
                        CONSTRAINT batch_type_validation CHECK (
                            (discount_type = 'course' AND batch_id IS NULL) OR
                            (discount_type = 'batch' AND batch_id IS NOT NULL)
                        ),
                        CONSTRAINT unique_active_discount UNIQUE (student_id, discount_type, course_id, batch_id, is_active)
                    )
                `);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_student_discounts_student ON student_discounts(student_id) WHERE is_active = TRUE`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_student_discounts_course ON student_discounts(course_id) WHERE is_active = TRUE`);
                console.log('[DB] ✓ Ensured student_discounts table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create student_discounts table:', error.message);
            }

            // One-time password-reset codes (OTP). Channel-agnostic (emailed today,
            // WhatsApp later); stored hashed with a short expiry.
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS password_reset_otps (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER,
                        code_hash TEXT NOT NULL,
                        channel TEXT DEFAULT 'email',
                        expires_at TIMESTAMPTZ NOT NULL,
                        used BOOLEAN DEFAULT false,
                        attempts INTEGER DEFAULT 0,
                        created_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_pwreset_user ON password_reset_otps(user_id) WHERE used = false`);
                console.log('[DB] ✓ Ensured password_reset_otps table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create password_reset_otps table:', error.message);
            }

            // First-login flag: everyone on the shared default password is asked to
            // set their own on first login. Adding the column defaults existing rows
            // to TRUE; admins are cleared (they set their own passwords).
            try {
                await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT true`);
                await client.query(`UPDATE users SET must_change_password = false WHERE (LOWER(role) = 'admin' OR is_super_admin = true) AND must_change_password IS DISTINCT FROM false`);
                console.log('[DB] ✓ Ensured users.must_change_password column exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to add must_change_password column:', error.message);
            }

            // Invoice course/grade/batch ids for clean course/batch/grade filtering.
            try {
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS course_id INTEGER`);
                // A batch can have its own monthly fee (e.g. an adults' batch at a flat
                // ₹1,500 whatever the grade); empty = the grade's fee applies.
                await client.query(`ALTER TABLE batches ADD COLUMN IF NOT EXISTS monthly_fee NUMERIC`);
                // One student of a fixed-fee batch can be billed by their grade
                // instead (ticked on their profile); everyone else is untouched.
                await client.query(`ALTER TABLE student_course_grades ADD COLUMN IF NOT EXISTS use_grade_fee BOOLEAN NOT NULL DEFAULT false`);
                // Expenses (Admin -> Expenses). Deleting is the super admin's and
                // only hides the row (is_deleted), so totals can be audited.
                await client.query(`
                    CREATE TABLE IF NOT EXISTS expenses (
                        id SERIAL PRIMARY KEY,
                        expense_date DATE NOT NULL,
                        category VARCHAR(80) NOT NULL,
                        particulars TEXT NOT NULL,
                        amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
                        paid_to VARCHAR(200),
                        payment_mode VARCHAR(30),
                        location_id INTEGER,
                        teacher_id INTEGER,
                        for_month VARCHAR(7),
                        reference_no VARCHAR(100),
                        reference_url TEXT,
                        reference_name TEXT,
                        notes TEXT,
                        created_by INTEGER, created_by_name VARCHAR(200), created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_by INTEGER, updated_by_name VARCHAR(200), updated_at TIMESTAMPTZ,
                        is_deleted BOOLEAN NOT NULL DEFAULT false, deleted_by_name VARCHAR(200), deleted_at TIMESTAMPTZ
                    )`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses (expense_date) WHERE is_deleted = false`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS grade_id INTEGER`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS batch_id INTEGER`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS original_amount NUMERIC`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_percentage NUMERIC DEFAULT 0`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_amount NUMERIC DEFAULT 0`);
                console.log('[DB] ✓ Ensured invoice course/grade/batch + discount columns exist');
            } catch (error) {
                console.error('[DB] ✗ Failed to add invoice columns:', error.message);
            }

            // fee_structures batch support.
            try {
                await client.query(`ALTER TABLE fee_structures ADD COLUMN IF NOT EXISTS batch_ids INTEGER[] DEFAULT ARRAY[]::INTEGER[]`);
            } catch (error) {
                console.error('[DB] ✗ Failed to add fee_structures.batch_ids:', error.message);
            }

            // Create salaries table if not exists
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS salaries (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        role VARCHAR(50),
                        base_salary DECIMAL(10,2),
                        payment_frequency VARCHAR(50) DEFAULT 'Monthly',
                        bank_account_name VARCHAR(255),
                        bank_account_number VARCHAR(50),
                        bank_ifsc VARCHAR(20),
                        upi_id VARCHAR(255),
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured salaries table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create salaries table:', error.message);
            }

            // Create salary_payments table if not exists
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS salary_payments (
                        id SERIAL PRIMARY KEY,
                        salary_id INTEGER REFERENCES salaries(id) ON DELETE CASCADE,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        amount DECIMAL(10,2),
                        payment_date DATE,
                        payment_method VARCHAR(50),
                        transaction_id VARCHAR(255),
                        payment_period VARCHAR(100),
                        notes TEXT,
                        status VARCHAR(50) DEFAULT 'paid',
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured salary_payments table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create salary_payments table:', error.message);
            }

            // Create invoice_payments table if not exists
            // --- Attendance (teachers mark in class; parents see it in the app) ---
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS class_sessions (
                        id SERIAL PRIMARY KEY,
                        batch_id INTEGER NOT NULL,
                        session_date DATE NOT NULL,
                        start_time TIME,
                        end_time TIME,
                        -- held: class ran. cancelled: the academy called it off and owes a
                        -- make-up. makeup: an extra class given back for a cancelled one.
                        status VARCHAR(20) NOT NULL DEFAULT 'held',
                        cancel_reason TEXT,
                        makeup_for INTEGER,
                        compensated_by INTEGER,
                        teacher_id INTEGER,
                        marked_by INTEGER,
                        marked_at TIMESTAMPTZ,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_session_batch_date
                    ON class_sessions (batch_id, session_date)`);
                await client.query(`
                    CREATE TABLE IF NOT EXISTS attendance (
                        id SERIAL PRIMARY KEY,
                        session_id INTEGER NOT NULL REFERENCES class_sessions(id) ON DELETE CASCADE,
                        student_id INTEGER NOT NULL,
                        status VARCHAR(20) NOT NULL DEFAULT 'present',
                        remark TEXT,
                        marked_by INTEGER,
                        marked_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_attendance_session_student
                    ON attendance (session_id, student_id)`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_attendance_student
                    ON attendance (student_id)`);
                // What the teacher taught that day, shown to parents in the app.
                await client.query(`ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS class_note TEXT`);
                // Make-up lifecycle on the cancelled class: owed -> scheduled
                // (compensated_by) -> closed (closed_at), and a same-day reminder.
                await client.query(`ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`);
                await client.query(`ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS closed_by_name VARCHAR(200)`);
                await client.query(`ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ`);
                // School holidays: no classes anywhere that day; families see the list.
                await client.query(`CREATE TABLE IF NOT EXISTS holidays (
                    id SERIAL PRIMARY KEY, holiday_date DATE NOT NULL UNIQUE, name VARCHAR(120) NOT NULL, note TEXT,
                    created_by INTEGER, created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`);
                // One student's make-up: absent from a class, attends another batch's
                // class (any batch) on a later day. Shown on that batch's roster.
                await client.query(`CREATE TABLE IF NOT EXISTS student_makeups (
                    id SERIAL PRIMARY KEY, student_id INTEGER NOT NULL,
                    missed_session_id INTEGER, missed_date DATE, missed_batch_id INTEGER,
                    batch_id INTEGER NOT NULL, makeup_date DATE NOT NULL,
                    status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
                    note TEXT, created_by INTEGER, created_by_name VARCHAR(200),
                    created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW())`);
                await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_student_makeup_live
                    ON student_makeups (student_id, batch_id, makeup_date) WHERE status <> 'cancelled'`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_student_makeups_target ON student_makeups (batch_id, makeup_date)`);
                // The four default holidays, once (the admin edits or removes them later).
                await client.query(`CREATE TABLE IF NOT EXISTS app_settings (key VARCHAR(64) PRIMARY KEY, value TEXT, updated_at TIMESTAMPTZ DEFAULT NOW(), updated_by INTEGER)`);
                const seeded = (await client.query(`SELECT 1 FROM app_settings WHERE key = 'holidays_seeded'`).catch(() => ({ rows: [1] }))).rows.length;
                if (!seeded) {
                    for (const [d, n] of [['2027-01-15', 'Pongal'], ['2027-08-25', 'Gokulashtami'], ['2027-09-04', 'Vinayaka Chathurthi'], ['2027-10-29', 'Deepavali']]) {
                        await client.query(`INSERT INTO holidays (holiday_date, name, note) VALUES ($1, $2, 'Default holiday: please check the date') ON CONFLICT (holiday_date) DO NOTHING`, [d, n]);
                    }
                    await client.query(`INSERT INTO app_settings (key, value) VALUES ('holidays_seeded', 'true') ON CONFLICT (key) DO NOTHING`).catch(() => {});
                }
        // Overseas families: billed in their own currency (USD, GBP, …) from the
        // overseas fee list, and they pay online by card. NULL = India (INR,
        // pays by UPI screenshot; no online payment).
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_currency VARCHAR(3)`);
        await client.query(`CREATE TABLE IF NOT EXISTS overseas_fees (
            id SERIAL PRIMARY KEY, currency VARCHAR(3) NOT NULL, course_id INTEGER NOT NULL, grade_id INTEGER,
            monthly_fee NUMERIC NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ DEFAULT NOW())`);
        await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS overseas_fees_unique
            ON overseas_fees (currency, course_id, COALESCE(grade_id, 0))`);
        // One-off bill adjustment by the office: on leave (waived, status
        // 'waived', amount 0) or reduced to an amount, with the reason kept.
        await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS adjustment_amount NUMERIC`);
        await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS adjustment_reason TEXT`);
        await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS adjusted_at TIMESTAMPTZ`);
        await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS adjusted_by_name VARCHAR(200)`);
        // Leave requests: a family asks for a child (kind 'student'), a teacher
        // for herself (kind 'teacher'). Approved by the admin, or by the
        // student's batch teacher for a student.
        await client.query(`CREATE TABLE IF NOT EXISTS leave_requests (
            id SERIAL PRIMARY KEY, kind VARCHAR(10) NOT NULL, user_id INTEGER NOT NULL, requested_by INTEGER NOT NULL,
            from_date DATE NOT NULL, to_date DATE NOT NULL, reason TEXT, status VARCHAR(12) NOT NULL DEFAULT 'pending',
            decided_by INTEGER, decided_by_name VARCHAR(200), decided_at TIMESTAMPTZ, decision_note TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW())`);
        await client.query(`CREATE INDEX IF NOT EXISTS leave_requests_user_dates ON leave_requests (user_id, from_date, to_date)`);
        // Where an account came from (admin / app / website / import) and when
        // it last signed in, and from which client — so the office knows who
        // registered themselves and who actually uses the app.
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS registered_via VARCHAR(20)`);
        // Students: the father's name is father_name; the mother's name here.
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS mother_name VARCHAR(255)`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS registered_by INTEGER`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_client VARCHAR(20)`);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS login_count INTEGER DEFAULT 0`);
        await client.query(`UPDATE users SET registered_via = 'website' WHERE registered_via IS NULL AND notes LIKE 'Registered on the website%'`);
        // Audit log: every change made through the system (who, when, what, from where).
        await client.query(`CREATE TABLE IF NOT EXISTS audit_log (
            id SERIAL PRIMARY KEY, at TIMESTAMPTZ DEFAULT NOW(), actor_id INTEGER, actor_name VARCHAR(200), actor_role VARCHAR(30),
            method VARCHAR(10), route VARCHAR(200), action VARCHAR(120), target VARCHAR(200), status INTEGER, ip VARCHAR(64), client VARCHAR(20),
            details JSONB)`);
        await client.query(`CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at DESC)`);
                console.log('[DB] ✓ Ensured attendance tables exist');
            } catch (error) {
                console.error('[DB] ✗ Failed to create attendance tables:', error.message);
            }

            // Which channels each kind of notification may use. A row missing
            // means "all channels", so behaviour is unchanged until an admin
            // edits it; all three false means nothing is sent for that event.
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS notification_settings (
                        event_key VARCHAR(64) PRIMARY KEY,
                        in_app BOOLEAN NOT NULL DEFAULT true,
                        push BOOLEAN NOT NULL DEFAULT true,
                        email BOOLEAN NOT NULL DEFAULT true,
                        updated_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_by INTEGER
                    )
                `);
                console.log('[DB] ✓ Ensured notification_settings table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create notification_settings:', error.message);
            }

            // Instagram reels shown on the families' app home. Filled by
            // syncInstagram() from the academy's own account; the cover picture
            // is stored here so the app never loads Instagram's expiring links.
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS instagram_media (
                        id VARCHAR(40) PRIMARY KEY,
                        caption TEXT,
                        permalink TEXT,
                        media_type VARCHAR(20),
                        product_type VARCHAR(20),
                        posted_at TIMESTAMPTZ,
                        thumb BYTEA,
                        thumb_type VARCHAR(60),
                        hidden BOOLEAN DEFAULT false,
                        fetched_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
            } catch (error) {
                console.error('[DB] ✗ Failed to create instagram_media:', error.message);
            }
            // The reel's video file, played inside the app. Instagram's link
            // expires after a few days; every hourly sync replaces it.
            await client.query('ALTER TABLE instagram_media ADD COLUMN IF NOT EXISTS video_url TEXT').catch(() => {});

            // Small key/value store for things an admin sets once, such as the
            // app version families should be running.
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS app_settings (
                        key VARCHAR(64) PRIMARY KEY,
                        value TEXT,
                        updated_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_by INTEGER
                    )
                `);
                console.log('[DB] ✓ Ensured app_settings table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create app_settings:', error.message);
            }

            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS invoice_payments (
                        id SERIAL PRIMARY KEY,
                        invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
                        student_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                        amount DECIMAL(10,2),
                        payment_method VARCHAR(50) DEFAULT 'UPI',
                        transaction_id VARCHAR(255),
                        payment_date DATE,
                        proof_url TEXT,
                        status VARCHAR(50) DEFAULT 'submitted',
                        notes TEXT,
                        submitted_at TIMESTAMPTZ DEFAULT NOW(),
                        approved_at TIMESTAMPTZ,
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured invoice_payments table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create invoice_payments table:', error.message);
            }

            // --- Fee ledger (Phase 1) ---
            // invoice_payments is THE ledger: every rupee (cash at the office,
            // Razorpay, approved proof) is one row here, and an invoice is paid only
            // through it. Receipts, the collecting admin and reversals live here so
            // app, reports and the cash drawer always agree.
            try {
                const ledgerCols = [
                    ['receipt_number', 'VARCHAR(40)'],
                    ['collected_by', 'INTEGER'],
                    ['collected_by_name', 'TEXT'],
                    ['paid_at', 'TIMESTAMPTZ'],
                    ['reversed_at', 'TIMESTAMPTZ'],
                    ['reversed_by', 'INTEGER'],
                    ['reversed_by_name', 'TEXT'],
                    ['reversal_reason', 'TEXT'],
                ];
                for (const [col, type] of ledgerCols) {
                    await client.query(`ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS ${col} ${type}`);
                }
                // One screenshot can pay several bills (a family's "Pay all"):
                // its rows share a proof_group and are approved together.
                await client.query(`ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS proof_group VARCHAR(40)`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS prorated_from DATE`);
                await client.query(`CREATE SEQUENCE IF NOT EXISTS payment_receipt_seq START 1`);
                console.log('[DB] ✓ Fee ledger columns + receipt sequence ready');
                // Extra bills (costumes, grade-exam fees, events, books, uniforms…):
                // one record per bill the academy raises, either assigned to a set
                // of students or offered for families to order. Each student's
                // part is an ordinary invoice linked by charge_id, so it is paid
                // through the same ledger (cash, screenshot, UPI) as monthly fees.
                await client.query(`
                    CREATE TABLE IF NOT EXISTS fee_charges (
                        id SERIAL PRIMARY KEY,
                        title TEXT NOT NULL,
                        category VARCHAR(40) NOT NULL DEFAULT 'Other',
                        description TEXT,
                        amount NUMERIC(10,2) NOT NULL,
                        due_date DATE,
                        mode VARCHAR(20) NOT NULL DEFAULT 'assigned',
                        audience JSONB NOT NULL DEFAULT '{"type":"all"}',
                        options JSONB NOT NULL DEFAULT '[]',
                        status VARCHAR(20) NOT NULL DEFAULT 'open',
                        created_by INTEGER,
                        created_by_name TEXT,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS charge_id INTEGER`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS charge_option TEXT`);
                await client.query(`ALTER TABLE invoices ADD COLUMN IF NOT EXISTS quantity INTEGER`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_invoices_charge ON invoices (charge_id) WHERE charge_id IS NOT NULL`);
                // The fees pages look bills up by month and by student, and each
                // bill's latest payment/screenshot: without these every lookup
                // read the whole table.
                await client.query(`CREATE INDEX IF NOT EXISTS idx_invoices_period ON invoices (billing_period)`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_invoices_student ON invoices (student_id)`);
                await client.query(`CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments (invoice_id, id DESC)`);
            } catch (error) {
                console.error('[DB] ✗ Fee ledger columns failed:', error.message);
            }
            // Database-level duplicate locks. Each in its own try: if old duplicate
            // rows already exist the index can't be built — log it rather than stop
            // startup (the generator's own check still prevents new duplicates).
            try {
                await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_invoice_student_course_period
                    ON invoices (student_id, course_id, billing_period) WHERE course_id IS NOT NULL`);
                console.log('[DB] ✓ Duplicate-bill lock (student + course + month)');
            } catch (error) {
                console.error('[DB] ✗ Duplicate-bill lock NOT created (existing duplicate bills?):', error.message);
            }
            try {
                await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS uniq_payment_razorpay_txn
                    ON invoice_payments (transaction_id)
                    WHERE payment_method = 'Razorpay' AND transaction_id IS NOT NULL AND status = 'approved'`);
                console.log('[DB] ✓ Razorpay double-record lock');
            } catch (error) {
                console.error('[DB] ✗ Razorpay double-record lock NOT created:', error.message);
            }
            // Backfill: invoices marked paid before the ledger existed (the old
            // "Mark paid" flipped status only) get one ledger row each, so cash
            // collected in the past finally appears in collection reports.
            // Idempotent: only for paid invoices with no live ledger row.
            try {
                const orphans = await client.query(`
                    SELECT i.id, i.student_id, i.amount, i.payment_details, i.updated_at
                    FROM invoices i
                    WHERE LOWER(i.status) = 'paid'
                      AND NOT EXISTS (SELECT 1 FROM invoice_payments p
                                      WHERE p.invoice_id = i.id AND p.status = 'approved')`);
                let filled = 0;
                for (const o of orphans.rows) {
                    try {
                        const pd = (o.payment_details && typeof o.payment_details === 'object') ? o.payment_details : {};
                        const method = String(pd.payment_method || 'Offline').slice(0, 50);
                        const dateStr = /^\d{4}-\d{2}-\d{2}/.test(String(pd.payment_date || ''))
                            ? String(pd.payment_date).slice(0, 10) : null;
                        await client.query(
                            `INSERT INTO invoice_payments (invoice_id, student_id, amount, payment_method, transaction_id,
                                payment_date, status, approved_at, paid_at, notes, receipt_number)
                             VALUES ($1, $2, $3, $4, $5, COALESCE($6::date, $7::date, CURRENT_DATE), 'approved',
                                COALESCE($7, NOW()), COALESCE($7, NOW()),
                                'Recorded automatically: marked paid before the payment ledger existed',
                                'NDA-R-' || lpad(nextval('payment_receipt_seq')::text, 6, '0'))`,
                            [o.id, o.student_id, o.amount, method, pd.transaction_id || null, dateStr, o.updated_at]
                        );
                        filled++;
                    } catch (e) {
                        console.error(`[DB] Ledger backfill skipped invoice #${o.id}:`, e.message);
                    }
                }
                // Earlier approved payments (Razorpay / approved proofs) get receipts too.
                const numbered = await client.query(`
                    UPDATE invoice_payments
                    SET receipt_number = 'NDA-R-' || lpad(nextval('payment_receipt_seq')::text, 6, '0'),
                        paid_at = COALESCE(paid_at, approved_at, submitted_at)
                    WHERE status = 'approved' AND receipt_number IS NULL`);
                if (filled || numbered.rowCount) {
                    console.log(`[DB] ✓ Ledger backfill: ${filled} paid invoice(s) recorded, ${numbered.rowCount} receipt number(s) assigned`);
                }
            } catch (error) {
                console.error('[DB] ✗ Ledger backfill failed:', error.message);
            }

            // Create notifications table if not exists
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS notifications (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        title VARCHAR(255) NOT NULL,
                        message TEXT,
                        type VARCHAR(50) DEFAULT 'info',
                        is_read BOOLEAN DEFAULT false,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured notifications table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create notifications table:', error.message);
            }

            // Create event_notifications table if not exists
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS event_notifications (
                        id SERIAL PRIMARY KEY,
                        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                        event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
                        is_read BOOLEAN DEFAULT false,
                        created_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                console.log('[DB] ✓ Ensured event_notifications table exists');
            } catch (error) {
                console.error('[DB] ✗ Failed to create event_notifications table:', error.message);
            }

            // Fix events FK constraints that might block user deletion
            try {
                // Drop the constraint if it exists (safe even if it doesn't)
                await client.query(`
                    ALTER TABLE IF EXISTS events
                    DROP CONSTRAINT IF EXISTS events_created_by_fkey
                `);
                // Only re-add if the created_by column actually exists
                const colCheck = await client.query(`
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'events' AND column_name = 'created_by'
                `);
                if (colCheck.rows.length > 0) {
                    await client.query(`
                        ALTER TABLE IF EXISTS events
                        ADD CONSTRAINT events_created_by_fkey
                        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
                    `);
                    console.log('[DB] ✓ Fixed events_created_by_fkey to ON DELETE SET NULL');
                } else {
                    console.log('[DB] ✓ events.created_by column not present, no FK fix needed');
                }
            } catch (error) {
                console.error('[DB] ✗ Failed to fix events FK:', error.message);
            }

            // Drop restrictive CHECK constraint on notifications.type
            try {
                await client.query(`
                    ALTER TABLE IF EXISTS notifications
                    DROP CONSTRAINT IF EXISTS notifications_type_check
                `);
                console.log('[DB] ✓ Dropped notifications_type_check constraint');
            } catch (error) {
                console.error('[DB] ✗ Failed to drop notifications_type_check:', error.message);
            }

            // Create user_id sequence and backfill existing users
            try {
                await client.query(`CREATE SEQUENCE IF NOT EXISTS user_id_seq START WITH 1`);
                console.log('[DB] ✓ Ensured user_id_seq sequence exists');
                await client.query(`
                    SELECT setval('user_id_seq', GREATEST(
                        (SELECT last_value FROM user_id_seq),
                        COALESCE((SELECT MAX(CAST(substring(user_id from '^NDA-[0-9]{4}-([0-9]+)$') AS bigint)) FROM users
                                   WHERE user_id ~ '^NDA-[0-9]{4}-[0-9]+$'), 0)))`);

                // Backfill user_id for any users that don't have one
                const usersWithoutId = await client.query(
                    `SELECT id FROM users WHERE user_id IS NULL ORDER BY id`
                );
                if (usersWithoutId.rows.length > 0) {
                    console.log(`[DB] Backfilling user_id for ${usersWithoutId.rows.length} users...`);
                    const year = new Date().getFullYear();
                    for (const row of usersWithoutId.rows) {
                        const seqVal = await client.query(`SELECT nextval('user_id_seq') as seq`);
                        const userId = `NDA-${year}-${String(seqVal.rows[0].seq).padStart(4, '0')}`;
                        await client.query(
                            `UPDATE users SET user_id = $1 WHERE id = $2`,
                            [userId, row.id]
                        );
                    }
                    console.log(`[DB] ✓ Backfilled user_id for ${usersWithoutId.rows.length} users`);
                }
            } catch (error) {
                console.error('[DB] ✗ Failed to setup user_id sequence:', error.message);
            }

            console.log(`[DB] ✅ Schema migration completed! Success: ${successCount}, Failed: ${failCount}`);

            // Verify final state - show users table columns after migration
            console.log('[DB] FINAL VERIFICATION - Querying users columns after migration:');
            const finalColumns = await client.query(`
                SELECT a.attname as column_name
                FROM pg_catalog.pg_attribute a
                JOIN pg_catalog.pg_class c ON a.attrelid = c.oid
                JOIN pg_catalog.pg_namespace n ON c.relnamespace = n.oid
                WHERE c.relname = 'users' AND n.nspname = current_schema()
                AND a.attnum > 0 AND NOT a.attisdropped
                ORDER BY a.attnum
            `);
            console.log('[DB] Final users columns:', finalColumns.rows.map(r => r.column_name).join(', '));

            // Check specifically for updated_at
            const hasUpdatedAt = finalColumns.rows.some(r => r.column_name === 'updated_at');
            console.log(`[DB] users.updated_at exists: ${hasUpdatedAt ? '✓ YES' : '✗ NO'}`);

        } catch (error) {
            console.error('[DB] Migration error:', error);
            throw error;
        } finally {
            await client.query('RESET statement_timeout').catch(() => {});
            client.release();
        }
    };

    // Run auto-migration
    await autoMigrateSchema();

    // --- Database Seeding Function ---
    const seedCourses = async () => {
        try {
            const courseCountResult = await pool.query('SELECT COUNT(*) FROM courses');
            const courseCount = parseInt(courseCountResult.rows[0].count);
            
            if (courseCount === 0) {
                console.log('[DB] No courses found. Seeding initial courses...');
                const initialCourses = [
                    { name: 'Bharatanatyam', description: 'Explore the grace and storytelling of classical Indian dance.', icon: 'Bharatanatyam' },
                    { name: 'Vocal', description: 'Develop your singing voice with professional training techniques.', icon: 'Vocal' },
                    { name: 'Drawing', description: 'Learn to express your creativity through sketching and painting.', icon: 'Drawing' },
                    { name: 'Abacus', description: 'Enhance mental math skills and concentration with our abacus program.', icon: 'Abacus' }
                ];
                
                for (const course of initialCourses) {
                    await pool.query(
                        'INSERT INTO courses (name, description, icon) VALUES ($1, $2, $3)',
                        [course.name, course.description, course.icon]
                    );
                }
                console.log('[DB] Courses seeded successfully.');
            }
        } catch (error) {
            console.error('[DB] Error seeding courses:', error);
        }
    };

    // Seed courses if the table exists but is empty
    try {
        await seedCourses();
    } catch (e) {
        console.log('[DB] Could not seed courses (table may not exist yet):', e.message);
    }

    // --- Email Template ---
    const createEmailTemplate = (name, subject, message) => {
        const year = new Date().getFullYear();
        const logoUrl = 'https://www.nadanaloga.com/email-logo.png';
        const brandColorDark = '#333333';
        const backgroundColor = '#f4f5f7';
        const contentBackgroundColor = '#ffffff';
        const primaryTextColor = '#333333';
        const secondaryTextColor = '#555555';

        return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
            body { margin: 0; padding: 0; word-spacing: normal; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
            table, td, div, h1, p { font-family: 'Poppins', Arial, sans-serif; }
        </style>
    </head>
    <body style="margin: 0; padding: 0; background-color: ${backgroundColor};">
        <table role="presentation" style="width:100%;border-collapse:collapse;border:0;border-spacing:0;">
            <tr>
                <td align="center" style="padding:20px;">
                    <table role="presentation" style="max-width:602px;width:100%;border-collapse:collapse;border:1px solid #cccccc;border-spacing:0;text-align:left;background:${contentBackgroundColor};border-radius:8px;overflow:hidden;">
                        <tr>
                            <td align="center" style="padding:25px 0;border-bottom: 1px solid #eeeeee;">
                                <img src="${logoUrl}" alt="Nadanaloga Logo" width="250" style="height:auto;display:block;" />
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:36px 30px 42px 30px;">
                                <table role="presentation" style="width:100%;border-collapse:collapse;border:0;border-spacing:0;">
                                    <tr>
                                        <td style="padding:0 0 20px 0;">
                                            <h1 style="font-size:24px;margin:0;font-weight:700;color:${primaryTextColor};">${subject}</h1>
                                        </td>
                                    </tr>
                                    <tr>
                                        <td style="padding:0;">
                                            <p style="margin:0 0 12px 0;font-size:16px;line-height:24px;color:${secondaryTextColor};">Dear ${name},</p>
                                            <div style="font-size:16px;line-height:24px;color:${secondaryTextColor};">${message.replace(/\n/g, '<br>')}</div>
                                        </td>
                                    </tr>
                                    <tr>
                                       <td style="padding:30px 0 0 0;">
                                           <p style="margin:0;font-size:16px;line-height:24px;color:${secondaryTextColor};">Sincerely,</p>
                                           <p style="margin:0;font-size:16px;line-height:24px;color:${secondaryTextColor};">The Nadanaloga Team</p>
                                       </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                        <tr>
                            <td style="padding:30px;background:${brandColorDark};">
                                <table role="presentation" style="width:100%;border-collapse:collapse;border:0;border-spacing:0;font-size:14px;color:#ffffff;">
                                    <tr>
                                        <td style="padding:0;width:50%;" align="left">
                                            <p style="margin:0;font-family:'Poppins', Arial, sans-serif;">&copy; ${year} Nadanaloga.com</p>
                                        </td>
                                        <td style="padding:0;width:50%;" align="right">
                                            <p style="margin:0;font-family:'Poppins', Arial, sans-serif;">contact@nadanaloga.com</p>
                                        </td>
                                    </tr>
                                </table>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </body>
    </html>
        `;
    };

    const htmlToPlainText = (html) => html
        .replace(/<(head|style|script)[\s\S]*?<\/\1>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|h[1-6]|tr|li)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&copy;/g, '(c)').replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .split('\n').map(line => line.trim()).filter(Boolean).join('\n');

    // --- Nodemailer Transport ---
    let mailTransporter;
    let isEtherealMode = false;
    let smtpConfigInfo = {};
    try {
        if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
            isEtherealMode = true;
            smtpConfigInfo = { mode: 'ethereal', host: 'ethereal', user: 'test', passSet: false };
            console.log('\\n--- EMAIL IS IN TEST MODE ---');
            console.log('[Email] WARNING: SMTP environment variables are missing');
            console.log('[Email] Missing:', [
                !process.env.SMTP_HOST && 'SMTP_HOST',
                !process.env.SMTP_USER && 'SMTP_USER',
                !process.env.SMTP_PASS && 'SMTP_PASS'
            ].filter(Boolean).join(', '));
            console.log('[Email] Using Ethereal for testing - NO REAL EMAILS WILL BE SENT');
            console.log('-------------------------------------\\n');

            const testAccount = await nodemailer.createTestAccount();
            mailTransporter = nodemailer.createTransport({
                host: testAccount.smtp.host,
                port: testAccount.smtp.port,
                secure: testAccount.smtp.secure,
                auth: { user: testAccount.user, pass: testAccount.pass },
            });
        } else {
            const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
            const smtpUser = process.env.SMTP_USER;
            const smtpPass = process.env.SMTP_PASS;
            const maskedUser = smtpUser.length > 4 ? smtpUser.substring(0, 4) + '***' : '***';
            const maskedPass = smtpPass.length > 8 ? smtpPass.substring(0, 8) + '***' : '***';

            smtpConfigInfo = {
                mode: 'live',
                host: process.env.SMTP_HOST,
                port: smtpPort,
                user: maskedUser,
                passSet: true,
                passLength: smtpPass.length,
                fromEmail: process.env.SMTP_FROM_EMAIL || smtpUser
            };

            console.log('\\n--- EMAIL CONFIGURATION ---');
            console.log(`[Email] Host: ${process.env.SMTP_HOST}`);
            console.log(`[Email] Port: ${smtpPort}`);
            console.log(`[Email] User: ${maskedUser}`);
            console.log(`[Email] Pass: ${maskedPass} (length: ${smtpPass.length})`);
            console.log(`[Email] From: ${process.env.SMTP_FROM_EMAIL || smtpUser}`);

            mailTransporter = nodemailer.createTransport({
                host: process.env.SMTP_HOST,
                port: smtpPort,
                secure: smtpPort === 465,
                auth: { user: smtpUser, pass: smtpPass },
                requireTLS: smtpPort === 587,
            });

            await mailTransporter.verify();
            smtpConfigInfo.verified = true;
            console.log('[Email] SMTP connection verified successfully.');
            console.log('-----------------------------\\n');
        }
        // Every email gets a plain-text part and a Reply-To the academy reads. HTML-only
        // mail from a noreply address is a strong spam signal (Gmail put demo-booking
        // confirmations in Spam).
        if (mailTransporter) {
            const replyTo = process.env.REPLY_TO_EMAIL || 'nadanaloga2026@gmail.com';
            mailTransporter.use('compile', (mail, callback) => {
                if (!mail.data.replyTo) mail.data.replyTo = replyTo;
                if (!mail.data.text && typeof mail.data.html === 'string') {
                    mail.data.text = htmlToPlainText(mail.data.html);
                }
                callback();
            });
        }
    } catch (error) {
        smtpConfigInfo.verified = false;
        smtpConfigInfo.error = error.message;
        // Reset transporter so emails don't silently fail
        mailTransporter = null;
        isEtherealMode = true;
        console.error('\\n--- EMAIL CONFIGURATION FAILED ---');
        console.error('[Email] Could not connect to SMTP server.');
        console.error(`[Email] Host: ${process.env.SMTP_HOST}`);
        console.error(`[Email] User: ${process.env.SMTP_USER}`);
        console.error(`[Email] Error: ${error.message}`);
        console.error('[Email] Emails will be disabled until SMTP is fixed.');
        console.error('--------------------------------------\\n');
    }

    const app = express();
    
    // --- Middleware ---
    // Trust first proxy (nginx) so secure cookies work behind reverse proxy
    app.set('trust proxy', 1);
    app.use(express.json({
        limit: '50mb',
        // Keep the raw body so the Razorpay webhook can verify its HMAC signature.
        verify: (req, res, buf) => { req.rawBody = buf; }
    }));
    app.use(express.urlencoded({ limit: '50mb', extended: true }));

    const whitelist = [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:5500',
        'http://127.0.0.1:5500',
    ];
    if (process.env.CLIENT_URL) {
        whitelist.push(process.env.CLIENT_URL);
    }
    const corsOptions = { origin: whitelist, credentials: true };
    app.use(cors(corsOptions));

    // --- Static File Serving for Uploads ---
    app.use('/uploads', express.static(UPLOADS_DIR));

    // --- Session Management ---
    app.use(session({
        secret: process.env.SESSION_SECRET || 'a-secure-secret-key',
        resave: false,
        saveUninitialized: false,
        // Renew the cookie on every request, so someone using the admin module
        // daily is never signed out mid-task. Sessions live in Postgres, so a
        // redeploy does not drop them.
        rolling: true,
        store: new pgSession({
            pool: pool,
            tableName: 'session',
            createTableIfMissing: true,
        }),
        cookie: {
            maxAge: 1000 * 60 * 60 * 24 * 30, // 30 days, renewed on each request
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
        }
    }));

    // Which client is talking: the Android/iOS app sends X-Nadanaloga-Client
    // ('app' / 'app-web' for the iPhone web app); the website sends nothing.
    const clientOf = (req) => {
        const h = String(req.headers['x-nadanaloga-client'] || '').toLowerCase();
        const ua = String(req.headers['user-agent'] || '');
        if (h === 'app') return 'android';
        if (h === 'app-web') return 'iphone';
        // The Android app's HTTP client announces itself as Dart (older builds send no header).
        if (/^Dart\//i.test(ua) || /\bdart:io\b/i.test(ua)) return 'android';
        // The iPhone app is the web build served under /app/.
        if (/\/app\//.test(String(req.headers.referer || ''))) return /iPhone|iPad|Macintosh/i.test(ua) ? 'iphone' : 'android';
        return 'website';
    };
    // Audit log: every POST/PUT/PATCH/DELETE on the API, recorded when the
    // response finishes (actor, route, status, a trimmed copy of the body
    // without passwords). Read-only GETs are not logged.
    const AUDIT_SKIP = /^\/api\/(logout|session|notifications\/read|push-token|fcm|chat)/;
    const AUDIT_LABELS = [
        [/^POST \/api\/login$/, 'Signed in'], [/^POST \/api\/register$/, 'Registered'], [/^POST \/api\/register-family$/, 'Registered (website)'],
        [/^PUT \/api\/users\/\d+\/reset-password$/, 'Password reset to default'], [/^POST \/api\/users\/\d+\/reset-password$/, 'Password reset to default'],
        [/^POST \/api\/users\/\d+\/approve$/, 'Approved a sign-up'],
        [/^PUT \/api\/users\/\d+$/, 'Edited a person'], [/^DELETE \/api\/users\/\d+/, 'Deleted a person'], [/^POST \/api\/users\/\d+\/restore$/, 'Restored a person'],
        [/^PUT \/api\/household\/members\/\d+$/, 'Family edited own details'], [/^POST \/api\/set-password$/, 'Set own password'], [/^PUT \/api\/users\/\d+\/change-password$/, 'Changed password'],
        [/^POST \/api\/batches$/, 'Created a batch'], [/^PUT \/api\/batches\/\d+$/, 'Edited a batch'], [/^DELETE \/api\/batches\/\d+$/, 'Deleted a batch'],
        [/^POST \/api\/attendance\/mark$/, 'Marked attendance'], [/^POST \/api\/attendance\/cancel$/, 'Cancelled a class'], [/^POST \/api\/attendance\/reinstate$/, 'Undid a cancellation'],
        [/^POST \/api\/attendance\/makeup$/, 'Scheduled a make-up'], [/^POST \/api\/makeups\/\d+\/close$/, 'Closed a make-up'],
        [/^POST \/api\/fees\/collect-cash$/, 'Collected cash'], [/^PUT \/api\/invoice-payments\/\d+$/, 'Checked a payment screenshot'], [/^POST \/api\/payment-proofs$/, 'Uploaded a payment screenshot'],
        [/^POST \/api\/receipts\/[^/]+\/reverse$/, 'Reversed a receipt'], [/^POST \/api\/invoices\/\d+\/adjust$/, 'Adjusted a bill'], [/^DELETE \/api\/invoices\/\d+\/adjust$/, 'Removed a bill adjustment'],
        [/^POST \/api\/admin\/generate-monthly-invoices$/, 'Generated monthly bills'], [/^PUT \/api\/overseas-fees$/, 'Set an overseas fee'],
        [/^POST \/api\/leave-requests$/, 'Asked for leave'], [/^POST \/api\/leave-requests\/\d+\/decide$/, 'Decided a leave request'], [/^POST \/api\/leave-requests\/\d+\/cancel$/, 'Cancelled a leave request'],
        [/^POST \/api\/expenses/, 'Added an expense'], [/^DELETE \/api\/expenses/, 'Deleted an expense'], [/^(POST|PUT|DELETE) \/api\/staff-admins/, 'Changed staff admins'],
        [/^POST \/api\/notifications$/, 'Sent a notification'], [/^(POST|PUT|DELETE) \/api\/(events|notices|book-materials|grade-exams)/, 'Changed academy content'],
    ];
    const auditLabel = (method, route) => { const key = `${method} ${route.replace(/\?.*$/, '')}`; const hit = AUDIT_LABELS.find(([re]) => re.test(key)); return hit ? hit[1] : key; };
    const auditBody = (body) => {
        if (!body || typeof body !== 'object') return null;
        const out = {};
        for (const [k, v] of Object.entries(body)) {
            if (/password|secret|token|signature/i.test(k)) continue;
            out[k] = typeof v === 'string' ? v.slice(0, 200) : (Array.isArray(v) ? `[${v.length} items]` : (v && typeof v === 'object' ? '{…}' : v));
        }
        return out;
    };
    app.use((req, res, next) => {
        if (!/^(POST|PUT|PATCH|DELETE)$/.test(req.method) || !req.path.startsWith('/api/') || AUDIT_SKIP.test(req.path)) return next();
        res.on('finish', () => {
            try {
                const me = req.session?.user;
                const body = auditBody(req.body);
                // What the action was done to, in words: a name, 'bills 1379, 820', 'student 1234', 'batch 12'.
                const idInPath = (req.path.match(/\/(\d+)(\/|$)/) || [])[1];
                const target = body?.name ? String(body.name)
                    : body?.invoice_ids ? `bills ${String(body.invoice_ids).replace(/,/g, ', ')}`
                    : body?.student_id ? `student ${body.student_id}`
                    : body?.batch_id ? `batch ${body.batch_id}${body.date ? ` on ${body.date}` : ''}`
                    : body?.cancelled_session_id ? `class ${body.cancelled_session_id}`
                    : idInPath ? (/\/invoices\//.test(req.path) ? `bill ${idInPath}` : /\/users\//.test(req.path) ? `person ${idInPath}` : /\/leave-requests\//.test(req.path) ? `leave ${idInPath}` : `#${idInPath}`)
                    : null;
                pool.query(
                    `INSERT INTO audit_log (actor_id, actor_name, actor_role, method, route, action, target, status, ip, client, details)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                    [me ? me.id : null, me ? (me.name || null) : (body?.identifier || body?.email || null), me ? me.role : (req.path === '/api/login' ? 'visitor' : null),
                     req.method, req.originalUrl.slice(0, 200), auditLabel(req.method, req.path), target != null ? String(target).slice(0, 200) : null,
                     res.statusCode, String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().slice(0, 64), clientOf(req),
                     body ? JSON.stringify(body) : null]).catch(e => console.error('[Audit] write failed:', e.message));
            } catch (e) { console.error('[Audit] failed:', e.message); }
        });
        next();
    });

    // "Last used": families stay signed in for a year, so recording only at
    // sign-in would show most real app users as "never signed in". Any signed-in
    // API call stamps the login row, at most every 30 minutes per session.
    // login_count still counts real sign-ins only.
    app.use((req, res, next) => {
        const me = req.session?.user;
        if (me && me.id && req.path.startsWith('/api/') && req.path !== '/api/login' && req.path !== '/api/logout') {
            const now = Date.now();
            if (!req.session.seenAt || now - req.session.seenAt > 30 * 60 * 1000) {
                req.session.seenAt = now;
                pool.query(`UPDATE users SET last_login_at = NOW(), last_login_client = $2 WHERE id = $1`, [me.id, clientOf(req)])
                    .catch(e => console.error('[Seen] update failed:', e.message));
            }
        }
        next();
    });

    // Families should not be signed out of the app. The cookie is rolling, so
    // any use renews it: opening the app once a year is enough. Admins get a
    // shorter life because their account can change everyone's data and is more
    // often used on a shared or office machine.
    const SESSION_DAYS_ADMIN = 30;
    const SESSION_DAYS_FAMILY = 365;
    const applySessionLength = (req, user) => {
        const role = String(user?.role || '').toLowerCase();
        const days = (role === 'admin' || user?.is_super_admin === true)
            ? SESSION_DAYS_ADMIN
            : SESSION_DAYS_FAMILY;
        req.session.cookie.maxAge = days * 24 * 60 * 60 * 1000;
    };

    const ensureAuthenticated = (req, res, next) => {
        if (req.session.user) return next();
        res.status(401).json({ message: 'Unauthorized' });
    };

    // Admins: the super admin (is_super_admin) and staff admins (role Admin).
    // Staff admins view, add and edit; deleting is for the super admin only
    // (ensureSuperAdmin). A staff admin the super admin has disabled is
    // stopped on the next request, not only at the next sign-in.
    const ensureAdmin = async (req, res, next) => {
        const me = req.session.user;
        if (!me) {
            return res.status(401).json({ message: 'Unauthorized: You must be logged in to perform this action.' });
        }
        if (me.is_super_admin === true) return next();
        if (me.role && me.role.toLowerCase() === 'admin') {
            try {
                const row = (await pool.query('SELECT status, is_deleted, role FROM users WHERE id = $1', [me.id])).rows[0];
                if (!row || row.is_deleted || String(row.role || '').toLowerCase() !== 'admin'
                    || String(row.status || 'active').toLowerCase() !== 'active') {
                    req.session.destroy(() => {});
                    return res.status(401).json({ message: 'Your admin access has been turned off. Please contact the academy.' });
                }
            } catch (e) { return next(e); }
            return next();
        }
        res.status(403).json({ message: 'Forbidden: Administrative privileges required.' });
    };

    const ensureSuperAdmin = (req, res, next) => {
        if (!req.session.user) {
            return res.status(401).json({ message: 'Unauthorized: You must be logged in to perform this action.' });
        }
        if (req.session.user.is_super_admin === true) {
            return next();
        }
        res.status(403).json({ message: 'Only the super admin can do this. Please ask the super admin.' });
    };

    // --- Email & Notification Helpers ---
    // Send email in background (fire-and-forget, never blocks response)
    // Every email the server sends goes through here. It is sent only when
    // Admin -> Notification settings allows email for its event (passed as
    // eventKey, or recognised from the subject). Exceptions: mail to the
    // academy's own inbox, and eventKey 'essential' for mail the person asked
    // for (password reset, deletion request, demo booking). Stand-in child
    // addresses (...nadanaloga.local) are never mailed.
    const recentEmails = new Map();
    const sendEmailBackground = (to, name, subject, messageText, eventKey = null) => {
        const addr = String(to || '').trim();
        if (!addr.includes('@') || /\.nadanaloga\.local$/i.test(addr)) {
            console.log('[Email] Skipped (no real address):', subject, 'to:', addr || '(none)');
            return;
        }
        if (!mailTransporter) {
            console.log('[Email] Skipped (no transporter):', subject, 'to:', addr);
            return;
        }
        // Siblings targeted together resolve to the same family address:
        // send each message once.
        const dedupeKey = `${addr.toLowerCase()}|${subject}`;
        const now = Date.now();
        for (const [k, t] of recentEmails) if (now - t > 10 * 60 * 1000) recentEmails.delete(k);
        if (recentEmails.has(dedupeKey)) return;
        recentEmails.set(dedupeKey, now);
        (async () => {
            const toAcademy = addr.toLowerCase() === String(ADMIN_NOTIFY_EMAIL).toLowerCase();
            if (eventKey !== 'essential' && !toAcademy) {
                const ch = await channelsFor(eventKey, subject);
                if (!ch.email) {
                    console.log(`[Email] Off in notification settings (${eventKey || eventKeyForTitle(subject) || 'no matching setting'}): "${subject}" to ${addr}`);
                    return;
                }
            }
            await mailTransporter.sendMail({
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: addr,
                subject,
                html: createEmailTemplate(name, subject, messageText)
            });
            console.log(`📧 Email sent: "${subject}" to ${addr}`);
        })().catch(error => {
            console.error(`[Email] Failed "${subject}" to ${addr}:`, error.message);
        });
    };

    // Where admin notification emails go (new registrations, demo bookings, etc.).
    const ADMIN_NOTIFY_EMAIL = process.env.ADMIN_NOTIFY_EMAIL || 'nadanaloga2026@gmail.com';

    // Send push notification via FCM (fire-and-forget)
    const sendPushNotification = async (userId, title, body, imageUrl = null) => {
        if (!firebaseMessaging) {
            console.log(`[Push] Firebase not configured, skipping push for user ${userId}`);
            return; // Firebase not configured, skip push
        }
        try {
            // Get user's active FCM tokens
            // A child has no phone of its own: the parent signs in and registers
            // the device, so a push about the child goes to the parent's devices.
            const result = await pool.query(
                `SELECT DISTINCT fcm_token FROM user_fcm_tokens
                  WHERE is_active = true
                    AND (user_id = $1 OR user_id = (SELECT parent_id FROM users WHERE id = $1))`,
                [userId]
            );
            if (result.rows.length === 0) {
                console.log(`[Push] No FCM tokens found for user ${userId}`);
                return; // No tokens registered for this user
            }
            console.log(`[Push] Found ${result.rows.length} FCM tokens for user ${userId}`);

            const tokens = result.rows.map(r => r.fcm_token);

            // Send to all user's devices
            const response = await firebaseMessaging.sendEachForMulticast({
                tokens: tokens,
                notification: {
                    title: title,
                    body: body,
                    ...(imageUrl ? { imageUrl } : {}),
                },
                android: {
                    priority: 'high',
                    notification: {
                        sound: 'default',
                        channelId: 'nadanaloga_notifications',
                        ...(imageUrl ? { imageUrl } : {}),
                    },
                },
                apns: {
                    payload: {
                        aps: {
                            sound: 'default',
                            badge: 1,
                            ...(imageUrl ? { 'mutable-content': 1 } : {}),
                        },
                    },
                    ...(imageUrl ? { fcmOptions: { imageUrl } } : {}),
                },
            });

            // Deactivate invalid tokens
            response.responses.forEach((resp, idx) => {
                if (!resp.success && resp.error) {
                    const errorCode = resp.error.code;
                    if (errorCode === 'messaging/invalid-registration-token' ||
                        errorCode === 'messaging/registration-token-not-registered') {
                        pool.query(
                            'UPDATE user_fcm_tokens SET is_active = false WHERE fcm_token = $1',
                            [tokens[idx]]
                        ).catch(() => {});
                    }
                }
            });

            console.log(`📱 Push sent to user ${userId}: ${response.successCount} success, ${response.failureCount} failed`);
        } catch (error) {
            console.error(`[Push] Failed for user ${userId}:`, error.message);
        }
    };

    // Create in-app notification and send push (fire-and-forget)
    // --- Notification routing -------------------------------------------
    // Every kind of notification the academy sends, and which channels it may
    // use. The admin edits this at Admin -> Notifications; unticking all three
    // for a row means that event notifies nobody.
    const NOTIFICATION_EVENTS = [
        { key: 'registration.new_student', group: 'Registration', label: 'New student registered', detail: 'Tells the admin someone signed up.' },
        { key: 'registration.welcome',     group: 'Registration', label: 'Welcome / enrolment confirmed', detail: 'Sent to the family when their account is approved.' },
        { key: 'profile.updated',          group: 'Registration', label: 'Profile updated', detail: 'When an admin edits a student or teacher.' },
        { key: 'batch.allocation',         group: 'Batches',      label: 'Added to a batch' },
        { key: 'batch.transfer',           group: 'Batches',      label: 'Moved or removed from a batch' },
        { key: 'batch.teacher_changed',    group: 'Batches',      label: 'Teacher changed' },
        { key: 'fees.invoice_ready',       group: 'Fees',         label: "This month's fees are ready" },
        { key: 'fees.reminder',            group: 'Fees',         label: 'Fee reminder', detail: 'Sent while a bill is unpaid.' },
        { key: 'fees.payment_received',    group: 'Fees',         label: 'Payment received / receipt' },
        { key: 'fees.proof_rejected',      group: 'Fees',         label: 'Payment proof not accepted' },
        { key: 'attendance.absent_late',   group: 'Attendance',   label: 'Marked absent or late' },
        { key: 'attendance.class_note',    group: 'Attendance',   label: "Today's class note", detail: 'What the teacher taught that day.' },
        { key: 'attendance.class_off',     group: 'Attendance',   label: 'Class cancelled / make-up owed' },
        { key: 'leave.request',            group: 'Leave',        label: 'Leave request submitted', detail: 'Tells the batch teacher a family asked for leave.' },
        { key: 'leave.decision',           group: 'Leave',        label: 'Leave approved or declined' },
        { key: 'content.event',            group: 'Academy news', label: 'New event' },
        { key: 'content.notice',           group: 'Academy news', label: 'New notice' },
        { key: 'content.material',         group: 'Academy news', label: 'New study material' },
        { key: 'content.grade_exam',       group: 'Academy news', label: 'Grade exam' },
        { key: 'content.holiday',          group: 'Academy news', label: 'Holiday announced', detail: 'When the admin adds or changes a school holiday.' },
        { key: 'content.banner',           group: 'Academy news', label: 'Banner (offers and announcements)', detail: 'Sent once for a banner that has "Send as notification" ticked, with its picture.' },
        { key: 'app.update_available',    group: 'App',          label: 'New app version is ready', detail: 'Push only, to Android phones still on an older version, when you raise the latest build in App update.' },
    ];
    const NOTIFICATION_EVENT_KEYS = new Set(NOTIFICATION_EVENTS.map(e => e.key));
    // An event with no saved setting: in the app and as a push, not by email.
    const DEFAULT_CHANNELS = { in_app: true, push: true, email: false };

    // Cached because this is consulted on every notification. Cleared on save.
    let notificationSettings = null;
    const loadNotificationSettings = async () => {
        if (notificationSettings) return notificationSettings;
        const map = new Map();
        try {
            const { rows } = await pool.query('SELECT event_key, in_app, push, email FROM notification_settings');
            for (const r of rows) map.set(r.event_key, { in_app: r.in_app, push: r.push, email: r.email });
        } catch (e) {
            console.error('[Notification] could not read settings, allowing all:', e.message);
        }
        notificationSettings = map;
        return map;
    };
    const clearNotificationSettings = () => { notificationSettings = null; };

    // Most notifications identify themselves by title rather than by passing a
    // key, so this maps the titles actually in use onto the catalogue. A title
    // that matches nothing is left unrestricted rather than silently dropped.
    const eventKeyForTitle = (title) => {
        const t = String(title || '');
        if (/fees ready|new invoice/i.test(t)) return 'fees.invoice_ready';
        if (/fee reminder|fee payment reminder|payment overdue|fee overdue/i.test(t)) return 'fees.reminder';
        if (/payment received|receipt|payment reversed/i.test(t)) return 'fees.payment_received';
        if (/proof not accepted/i.test(t)) return 'fees.proof_rejected';
        if (/batch allocation|enrollment confirmed/i.test(t)) return 'batch.allocation';
        if (/batch removal|batch transfer|batch update|moved to/i.test(t)) return 'batch.transfer';
        if (/teacher changed/i.test(t)) return 'batch.teacher_changed';
        if (/enrollment updated|profile updated/i.test(t)) return 'profile.updated';
        if (/new gradeexam/i.test(t)) return 'content.grade_exam';
        if (/new bookmaterial/i.test(t)) return 'content.material';
        if (/new event|event invitation|^event\b/i.test(t)) return 'content.event';
        if (/new notice|^notice\b/i.test(t)) return 'content.notice';
        if (/new material|study material|book material|^material\b/i.test(t)) return 'content.material';
        if (/fee invoice/i.test(t)) return 'fees.invoice_ready';
        if (/grade exam|exam result/i.test(t)) return 'content.grade_exam';
        if (/new registration|new student/i.test(t)) return 'registration.new_student';
        if (/welcome/i.test(t)) return 'registration.welcome';
        return null;
    };

    /** Channels allowed for an event. Unknown or unset events use every channel. */
    // Something that matches no setting (course/location/fee-structure
    // announcements, salary notes...) is not sent on any channel: the academy
    // decides per event in Admin -> Notification settings, and asked that
    // nothing reach families until it switches things on.
    const UNKNOWN_EVENT_CHANNELS = { in_app: false, push: false, email: false };
    const channelsFor = async (eventKey, title) => {
        // Alerts meant for the academy's own admins are not family
        // notifications; the settings page does not govern them.
        if (eventKey === 'admin') return { in_app: true, push: true, email: false };
        const key = eventKey || eventKeyForTitle(title);
        if (!key) return UNKNOWN_EVENT_CHANNELS;
        const map = await loadNotificationSettings();
        return map.get(key) || DEFAULT_CHANNELS;
    };

    /** Whether this event may be emailed. Call before sending mail. */
    const emailAllowed = async (eventKey, title) => (await channelsFor(eventKey, title)).email;

    const createNotificationForUser = (userId, title, message, type = 'Info', eventKey = null, imageUrl = null) => {
        const validTypes = ['Info', 'Warning', 'Success', 'Error'];
        if (!validTypes.includes(type)) type = 'Info';
        (async () => {
            const ch = await channelsFor(eventKey, title);
            if (ch.in_app) {
                await pool.query(
                    'INSERT INTO notifications (user_id, title, message, type) VALUES ($1, $2, $3, $4)',
                    [userId, title, message, type]
                );
            }
            if (ch.push) sendPushNotification(userId, title, message, imageUrl);
        })().catch(error => {
            console.error(`[Notification] Failed for user ${userId}:`, error.message);
        });
    };

    // Fetch users by IDs
    // Rows for notifying people. `email` is the address to use: a child's
    // stand-in login address is swapped for the family's real one.
    const getUsersByIds = async (ids) => {
        if (!ids || ids.length === 0) return [];
        const result = await pool.query(
            'SELECT id, name, email, parent_id, contact_number FROM users WHERE id = ANY($1) AND is_deleted = false',
            [ids]
        );
        return (await attachContactEmails(result.rows)).map(u => ({ id: u.id, name: u.name, email: u.contact_email || u.email }));
    };

    // Fetch all active students and teachers
    const getActiveUsers = async (roleFilter) => {
        if (roleFilter) {
            const result = await pool.query(
                "SELECT id, name, email FROM users WHERE is_deleted = false AND LOWER(COALESCE(status, 'active')) = 'active' AND LOWER(role) = LOWER($1)",
                [roleFilter]
            );
            return result.rows;
        }
        // Everyone: children with a parent are reached through the parent
        // (one message per family, and the parent's inbox shows it).
        const result = await pool.query(
            "SELECT id, name, email, parent_id, contact_number FROM users WHERE is_deleted = false AND LOWER(COALESCE(status, 'active')) = 'active' AND LOWER(role) != 'admin' AND parent_id IS NULL"
        );
        return (await attachContactEmails(result.rows)).map(u => ({ id: u.id, name: u.name, email: u.contact_email || u.email }));
    };

    // Fetch all active admins (including super admins)
    const getActiveAdmins = async () => {
        const result = await pool.query(
            "SELECT id, name, email FROM users WHERE is_deleted = false AND LOWER(COALESCE(status, 'active')) = 'active' AND (LOWER(role) = 'admin' OR is_super_admin = true)"
        );
        return result.rows;
    };

    // Send a WhatsApp alert to the admin via Meta WhatsApp Cloud API. No-ops until
    // the env vars are set, so nothing breaks before onboarding is complete.
    // Requires an approved template with 3 body params: {{1}} name, {{2}} amount, {{3}} txn.
    const notifyAdminWhatsApp = async (studentName, amountStr, txnId, invoiceId) => {
        const token = process.env.WHATSAPP_ACCESS_TOKEN;
        const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
        const adminNumber = process.env.WHATSAPP_ADMIN_NUMBER;
        const templateName = process.env.WHATSAPP_TEMPLATE_NAME;
        const lang = process.env.WHATSAPP_TEMPLATE_LANG || 'en';
        if (!token || !phoneNumberId || !adminNumber || !templateName) return; // not configured
        try {
            const resp = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    messaging_product: 'whatsapp',
                    to: adminNumber,
                    type: 'template',
                    template: {
                        name: templateName,
                        language: { code: lang },
                        components: [{
                            type: 'body',
                            parameters: [
                                { type: 'text', text: String(studentName) },
                                { type: 'text', text: String(amountStr) },
                                { type: 'text', text: String(txnId) },
                            ],
                        }],
                    },
                }),
            });
            if (!resp.ok) {
                const err = await resp.text();
                console.error('[WhatsApp] send failed:', resp.status, err);
            } else {
                console.log(`[WhatsApp] Admin alerted for invoice #${invoiceId}`);
            }
        } catch (e) {
            console.error('[WhatsApp] error:', e.message);
        }
    };

    // The next NDA-YYYY-NNNN ID that no one has (skips any number taken by a
    // record imported or added with its own ID).
    const nextFreeUserId = async (db = pool) => {
        const year = new Date().getFullYear();
        for (let i = 0; i < 200; i++) {
            const seq = (await db.query(`SELECT nextval('user_id_seq') AS seq`)).rows[0].seq;
            const id = `NDA-${year}-${String(seq).padStart(4, '0')}`;
            const taken = (await db.query('SELECT 1 FROM users WHERE user_id = $1', [id])).rows.length;
            if (!taken) return id;
        }
        throw new Error('Could not find a free student ID.');
    };

    // Assign a newly-created student's grade for each course, from a
    // [{course_id, grade_id}] list optionally sent at registration time.
    const assignCourseGradesForStudent = async (studentId, courseGrades) => {
        if (!Array.isArray(courseGrades)) return;
        for (const cg of courseGrades) {
            const courseId = cg.course_id ?? cg.courseId;
            const gradeId = cg.grade_id ?? cg.gradeId;
            if (!courseId || !gradeId) continue;
            try {
                await pool.query(
                    `INSERT INTO student_course_grades (student_id, course_id, grade_id)
                     VALUES ($1, $2, $3)
                     ON CONFLICT (student_id, course_id)
                     DO UPDATE SET grade_id = EXCLUDED.grade_id, updated_at = NOW()`,
                    [studentId, courseId, gradeId]
                );
            } catch (e) {
                console.error('[Register] grade assign failed:', e.message);
            }
        }
    };

    // Create a profile linked to an existing account (the family head) so one
    // email can hold a teacher + her children, or a parent + several students.
    // The linked profile shares the family's single login: it gets a synthetic,
    // unique, non-functional email + random password (to satisfy the NOT NULL /
    // UNIQUE constraints) but nobody signs in as it. Returns the created row.
    const createLinkedFamilyProfile = async (existingAccountId, userData) => {
        const headRes = await pool.query('SELECT id, email, parent_id FROM users WHERE id = $1 AND is_deleted = false', [existingAccountId]);
        if (headRes.rows.length === 0) throw new Error('Existing account not found');
        const existing = headRes.rows[0];
        // Always link to the family head, never to another child.
        const headId = existing.parent_id || existing.id;
        let headEmail = existing.email;
        if (existing.parent_id) {
            const r = await pool.query('SELECT email FROM users WHERE id = $1', [headId]);
            headEmail = r.rows[0]?.email || existing.email;
        }

        const generatedUserId = await nextFreeUserId();
        // A child with no address of their own gets a placeholder the system
        // recognises as one (isRealEmail, is_child_placeholder), so notices go
        // to the parent via resolveFeeContact. Deriving it from the parent's
        // address with a +tag instead would look like a real mailbox to both
        // those checks, and shows families a confusing address.
        const syntheticEmail = `${generatedUserId.toLowerCase()}@child.nadanaloga.local`;
        // Same phone as the head: the family signs in through the head, so the
        // profile needs no password of its own. A different phone: this record
        // is that family's only way in, so it gets the default password.
        const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
        const headPhone = (await pool.query('SELECT contact_number FROM users WHERE id = $1', [headId])).rows[0]?.contact_number;
        const ownPhone = userData.contact_number || userData.contactNumber;
        const ownLogin = last10(ownPhone).length >= 7 && last10(ownPhone) !== last10(headPhone);
        const placeholderPassword = await bcrypt.hash(ownLogin ? (process.env.DEFAULT_FAMILY_PASSWORD || 'nadanaloga123') : uuidv4(), 10);

        const result = await pool.query(
            `INSERT INTO users (name, email, password, role, class_preference, photo_url, dob, sex, contact_number, address, date_of_joining, courses, father_name, standard, school_name, grade, notes, course_expertise, user_id, preferred_location_id, parent_id, display_name, is_primary)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, false) RETURNING *`,
            [
                userData.name,
                syntheticEmail,
                placeholderPassword,
                userData.role || 'Student',
                userData.class_preference || userData.classPreference,
                userData.photo_url || userData.photoUrl,
                userData.dob, userData.sex,
                userData.contact_number || userData.contactNumber,
                userData.address,
                userData.date_of_joining || userData.dateOfJoining,
                JSON.stringify(userData.courses || []),
                userData.father_name || userData.fatherName,
                userData.standard,
                userData.school_name || userData.schoolName,
                userData.grade, userData.notes,
                JSON.stringify(userData.course_expertise || userData.courseExpertise || []),
                generatedUserId,
                userData.preferred_location_id || userData.preferredLocationId || null,
                headId,
                userData.display_name || userData.displayName || userData.name,
            ]
        );
        if (ownLogin) await pool.query('UPDATE users SET must_change_password = true WHERE id = $1', [result.rows[0].id]);
        return result.rows[0];
    };

    // One-time repair (runs once, in the background): families who cannot sign
    // in at all with the default password.
    //  a) phone numbers whose only records are linked child profiles (random
    //     password, nobody could ever sign in) -> default password;
    //  b) office-added logins still on the old default 123456 that never set
    //     their own password -> default password.
    // Everyone affected is asked to set their own password at first sign-in.
    const repairUnusableLogins = async () => {
        try {
            const done = (await pool.query(`SELECT 1 FROM app_settings WHERE key = 'login_repair_v1'`)).rows.length;
            if (done) return;
            const def = process.env.DEFAULT_FAMILY_PASSWORD || 'nadanaloga123';
            const hash = await bcrypt.hash(def, 10);
            const a = await pool.query(
                `UPDATE users u SET password = $1, must_change_password = true, updated_at = NOW()
                  WHERE u.is_deleted = false AND LOWER(u.role) IN ('student', 'parent')
                    AND u.email ILIKE '%.nadanaloga.local'
                    AND LENGTH(REGEXP_REPLACE(COALESCE(u.contact_number, ''), '\D', '', 'g')) >= 7
                    AND NOT EXISTS (
                        SELECT 1 FROM users o WHERE o.is_deleted = false AND o.id <> u.id
                          AND o.email NOT ILIKE '%.nadanaloga.local'
                          AND RIGHT(REGEXP_REPLACE(COALESCE(o.contact_number, ''), '\D', '', 'g'), 10)
                            = RIGHT(REGEXP_REPLACE(COALESCE(u.contact_number, ''), '\D', '', 'g'), 10))
                  RETURNING u.id`, [hash]);
            let b = 0;
            const old = (await pool.query(
                `SELECT id, password FROM users WHERE is_deleted = false AND must_change_password = true
                    AND LOWER(role) IN ('student', 'parent', 'teacher') AND password IS NOT NULL`)).rows;
            for (const u of old) {
                if (await bcrypt.compare('123456', u.password)) {
                    await pool.query('UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2', [hash, u.id]);
                    b++;
                }
            }
            await pool.query(`INSERT INTO app_settings (key, value) VALUES ('login_repair_v1', $1) ON CONFLICT (key) DO NOTHING`,
                [JSON.stringify({ at: new Date().toISOString(), child_only_numbers: a.rowCount, old_default: b })]);
            console.log(`[Login repair] default password set on ${a.rowCount} child-only record(s) and ${b} old-default login(s)`);
        } catch (e) { console.error('[Login repair] failed:', e.message); }
    };

    // --- Fee due-date reminders ---------------------------------------------
    // Sends in-app + push + email reminders to students with unpaid invoices,
    // on a cadence around the due date (default: the 10th of the month). The
    // last_reminder_date column makes it idempotent — at most one reminder per
    // invoice per day, even if the job runs several times (restarts, retries).
    const daysBetween = (a, b) => Math.round((a.getTime() - b.getTime()) / 86400000);

    // Format/parse dates in LOCAL time (never UTC) so a positive-offset server
    // timezone doesn't shift the calendar day — that would break the
    // once-per-day idempotency guard and print off-by-one due dates.
    const toDateStr = (d) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const parseLocalDate = (v) => {
        if (!v) return null;
        if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate());
        const [y, m, d] = String(v).split('T')[0].split('-').map(Number);
        return new Date(y, (m || 1) - 1, d || 1);
    };

    // The effective due date: the invoice's own due_date, else the 10th of its
    // billing month (falling back to issue/created date, then today).
    const effectiveDueDate = (invoice) => {
        if (invoice.due_date) return parseLocalDate(invoice.due_date);
        const base = parseLocalDate(invoice.issue_date) || parseLocalDate(invoice.created_at) || new Date();
        return new Date(base.getFullYear(), base.getMonth(), 10);
    };

    // Reminder cadence relative to the due date: 3 and 1 days before, on the
    // day, then 1, 3 and every 7 days overdue.
    const shouldRemindToday = (due, today) => {
        const d = daysBetween(due, today); // days until due (negative = overdue)
        if (d === 3 || d === 1 || d === 0) return true;
        const overdue = -d;
        if (overdue > 0 && (overdue === 1 || overdue === 3 || overdue % 7 === 0)) return true;
        return false;
    };

    const runFeeReminders = async () => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const todayStr = toDateStr(today);
        let sent = 0, considered = 0;

        const { rows } = await pool.query(`
            SELECT i.id, i.course_name, i.amount, i.currency, i.due_date, i.issue_date,
                   i.created_at, i.billing_period, i.last_reminder_date, i.status,
                   u.id AS student_id, u.name AS student_name, u.email AS student_email, u.parent_id,
                   p.id AS parent_id_real, p.name AS parent_name, p.email AS parent_email,
                   (SELECT ip.status FROM invoice_payments ip
                    WHERE ip.invoice_id = i.id ORDER BY ip.submitted_at DESC LIMIT 1) AS payment_status
            FROM invoices i
            JOIN users u ON i.student_id = u.id AND u.is_deleted = false
            LEFT JOIN users p ON u.parent_id = p.id AND p.is_deleted = false
            WHERE i.status IN ('pending', 'overdue')
        `);

        for (const inv of rows) {
            considered++;
            // Skip if a proof is already awaiting verification, or already reminded today.
            if (inv.payment_status === 'submitted') continue;
            if (inv.last_reminder_date && toDateStr(parseLocalDate(inv.last_reminder_date)) === todayStr) continue;

            const due = effectiveDueDate(inv);
            if (!shouldRemindToday(due, today)) continue;

            // Send to the account that can actually receive it: the parent for a
            // child profile, otherwise the student.
            const recipientId = inv.parent_id_real || inv.student_id;
            const recipientName = inv.parent_name || inv.student_name || 'Student';
            const recipientEmail = inv.parent_email || inv.student_email;
            const amount = `${inv.currency || 'INR'} ${inv.amount}`;
            const overdue = daysBetween(today, due) > 0;
            const forWhom = inv.parent_id_real ? ` for ${inv.student_name}` : '';
            const dueStr = toDateStr(due);

            const title = overdue ? 'Fee Payment Overdue' : 'Fee Payment Reminder';
            const shortMsg = overdue
                ? `Fee of ${amount}${forWhom} (${inv.course_name || 'classes'}) was due on ${dueStr}. Please pay at the earliest.`
                : `Fee of ${amount}${forWhom} (${inv.course_name || 'classes'}) is due by ${dueStr}. Please pay and upload the receipt in the app.`;

            try {
                createNotificationForUser(recipientId, title, shortMsg, overdue ? 'Warning' : 'Info', 'fees.reminder');
                if (recipientEmail) {
                    const body = `Dear ${recipientName},\n\n${shortMsg}\n\n📋 Invoice #${inv.id}\n📚 Course: ${inv.course_name || 'Not specified'}\n💰 Amount: ${amount}\n📅 Due: ${dueStr}\n\nYou can pay via UPI (GPay / PhonePe / CRED) and upload the payment receipt in the app. We'll confirm once verified.\n\nBest regards,\nNadanaloga Academy Team`;
                    sendEmailBackground(recipientEmail, recipientName, `${title} - Invoice #${inv.id}`, body, 'fees.reminder');
                }
                await pool.query('UPDATE invoices SET last_reminder_date = $1 WHERE id = $2', [todayStr, inv.id]);
                sent++;
            } catch (e) {
                console.error(`[FeeReminders] Failed for invoice #${inv.id}:`, e.message);
            }
        }
        console.log(`[FeeReminders] Considered ${considered} unpaid invoice(s), sent ${sent} reminder(s).`);
        return { considered, sent };
    };

    // --- Auto monthly invoice generation ------------------------------------
    const MONTH_NAMES = ['January','February','March','April','May','June','July','August','September','October','November','December'];

    // Choose the best fee structure for a student's course, by grade then batch.
    // A structure with a specific grade only applies if it matches the student's
    // grade; a structure with no grade is a generic fallback.
    const pickBestFeeStructure = (candidates, grade, batchIds) => {
        const g = (grade || '').trim().toLowerCase();
        const eligible = candidates.filter((c) => {
            const cg = (c.grade || '').trim().toLowerCase();
            return !cg || cg === g;
        });
        const search = eligible.length ? eligible : candidates;
        let best = null, bestScore = -1;
        for (const c of search) {
            const cg = (c.grade || '').trim().toLowerCase();
            let score = 0;
            if (cg && cg === g) score += 2;
            if (Array.isArray(c.batch_ids) && c.batch_ids.some((b) => batchIds.includes(b))) score += 1;
            if (score > bestScore) { bestScore = score; best = c; }
        }
        return best;
    };

    // A student's monthly fee for a course: the batch's own fee when the
    // student's batch in that course has one, else the grade's fee. A student
    // marked "bill by grade" (scg.use_grade_fee) skips the batch's fee.
    const RAW_BATCH_FEE_SQL = `(SELECT b.monthly_fee FROM batches b
        WHERE b.course_id = scg.course_id AND scg.student_id = ANY(b.student_ids) AND b.monthly_fee > 0
        ORDER BY b.id LIMIT 1)`;
    const BATCH_FEE_SQL = `(SELECT b.monthly_fee FROM batches b
        WHERE b.course_id = scg.course_id AND scg.student_id = ANY(b.student_ids) AND b.monthly_fee > 0
          AND COALESCE(scg.use_grade_fee, false) = false
        ORDER BY b.id LIMIT 1)`;
    const EFFECTIVE_FEE_SQL = `COALESCE(${BATCH_FEE_SQL}, g.monthly_fee)`;
    // An overseas student (users.billing_currency set, alias su) is billed from the
    // overseas fee list in that currency: the exact grade's fee if listed, else the
    // course's. No listing = no fee (shows as "Fee not set up"). Everyone else: INR.
    const OVERSEAS_FEE_SQL = `(SELECT o.monthly_fee FROM overseas_fees o
        WHERE o.currency = su.billing_currency AND o.course_id = scg.course_id
          AND (o.grade_id = scg.grade_id OR o.grade_id IS NULL)
        ORDER BY o.grade_id NULLS LAST LIMIT 1)`;
    const STUDENT_FEE_SQL = `CASE WHEN COALESCE(su.billing_currency, 'INR') <> 'INR' THEN ${OVERSEAS_FEE_SQL} ELSE ${EFFECTIVE_FEE_SQL} END`;
    const STUDENT_CURRENCY_SQL = `COALESCE(NULLIF(su.billing_currency, ''), 'INR')`;
    const CURRENCY_SYMBOLS = { INR: '₹', USD: '$', CAD: 'C$', AUD: 'A$', SGD: 'S$', GBP: '£', EUR: '€', AED: 'AED ', MYR: 'RM ', NZD: 'NZ$', CHF: 'CHF ', SAR: 'SAR ', QAR: 'QAR ', OMR: 'OMR ', KWD: 'KD ', BHD: 'BD ', LKR: 'LKR ', JPY: '¥', HKD: 'HK$' };
    const normalizeCurrency = (c) => { const v = String(c || '').trim().toUpperCase(); return /^[A-Z]{3}$/.test(v) && v !== 'INR' ? v : null; };
    const money = (n, currency) => {
        const cur = String(currency || 'INR').toUpperCase();
        if (cur === 'INR') return `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;
        const v = Number(n || 0);
        return `${CURRENCY_SYMBOLS[cur] || `${cur} `}${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
    };

    // Create this month's invoice for every active student, from their course +
    // grade + batch fee. Idempotent: one invoice per student+course+month.
    // onlyStudentId: bill just this student now (added, approved, given a
    // grade, joining date changed) instead of waiting for the 6-hourly run.
    // forMonth (a Date in an earlier month, with onlyStudentId): create that
    // month's missing bill for one student — the office's "Create bill" for a
    // month the student attended but was never billed (added late, grade set
    // after the month ended). No "fees ready" message for those.
    const generateMonthlyInvoices = async (onlyStudentId = null, forMonth = null) => {
        const past = forMonth && onlyStudentId ? forMonth : null;
        const now = past ? new Date(past.getFullYear(), past.getMonth(), 15) : new Date();
        // "Has the student joined yet?" uses today's date in India: the server
        // clock is UTC, so a student joining today was skipped until 5:30 am.
        // For an earlier month: joined by that month's last day.
        const today = past ? new Date(past.getFullYear(), past.getMonth() + 1, 0) : parseLocalDate(istNow().date);
        const only = onlyStudentId ? Number(onlyStudentId) : null;
        const billingPeriod = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
        const monthFirst = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthTenth = new Date(now.getFullYear(), now.getMonth(), 10);
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();

        // Grade-based fees: a student's grade in each course.
        const gradeMapRes = await pool.query(`
            SELECT scg.student_id, scg.course_id, scg.grade_id, c.name AS course_name,
                   g.name AS grade_name, ${STUDENT_FEE_SQL} AS monthly_fee, ${STUDENT_CURRENCY_SQL} AS currency, scg.created_at AS enrolled_at
            FROM student_course_grades scg LEFT JOIN users su ON su.id = scg.student_id
            LEFT JOIN courses c ON scg.course_id = c.id
            LEFT JOIN grades g ON scg.grade_id = g.id
            WHERE g.is_active = true AND ($1::int IS NULL OR scg.student_id = $1)
        `, [only]);
        const gradeFeesByStudent = {};
        gradeMapRes.rows.forEach((r) => { (gradeFeesByStudent[r.student_id] = gradeFeesByStudent[r.student_id] || []).push(r); });

        const batchRes = await pool.query('SELECT id, course_id, student_ids FROM batches');
        // Resolve which batch a student belongs to for a given course (for invoice filtering).
        const resolveBatchId = (studentId, courseId) => {
            if (!courseId) return null;
            const b = batchRes.rows.find((r) =>
                r.course_id === courseId && Array.isArray(r.student_ids) && r.student_ids.includes(studentId));
            return b ? b.id : null;
        };

        const students = await pool.query(
            `SELECT id, name, date_of_joining FROM users
             WHERE LOWER(TRIM(role)) = 'student' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')
               AND ($1::int IS NULL OR id = $1)`, [only]
        );

        let created = 0, skipped = 0, prorated = 0, notYetJoined = 0;
        const newLines = []; // for one "fees ready" message per family

        // Create one idempotent, discount-aware, pro-rata-aware bill line.
        let overseasNoFee = 0;
        const createLine = async (student, courseName, courseId, monthly, gradeId, batchId, terms, currency = 'INR') => {
            if (!monthly || monthly <= 0) { if (currency !== 'INR') overseasNoFee++; return; }
            // Duplicate check by COURSE (not the "Course - Grade" label: a grade change
            // mid-month renamed the label and produced a second bill). Legacy rows with
            // no course_id still match by label. The unique index backs this up.
            const exists = await pool.query(
                `SELECT id FROM invoices WHERE student_id = $1 AND billing_period = $2
                   AND ((course_id IS NOT NULL AND course_id = $3) OR (course_id IS NULL AND course_name = $4))
                 LIMIT 1`,
                [student.id, billingPeriod, courseId || null, courseName]
            );
            if (exists.rows.length > 0) { skipped++; return; }
            // INR bills are whole rupees; other currencies keep cents.
            const round = (v) => currency === 'INR' ? Math.round(v) : Math.round(v * 100) / 100;
            const base = round(monthly * terms.factor);
            let discountPct = null, discountAmt = null, finalAmount = base;
            if (courseId) {
                const dRes = await pool.query(
                    `SELECT discount_percentage FROM student_discounts
                     WHERE student_id = $1 AND course_id = $2 AND is_active = TRUE
                     ORDER BY CASE WHEN discount_type = 'batch' THEN 1 ELSE 2 END, discount_percentage DESC LIMIT 1`,
                    [student.id, courseId]
                );
                if (dRes.rows.length > 0) {
                    discountPct = parseFloat(dRes.rows[0].discount_percentage);
                    discountAmt = round((base * discountPct) / 100);
                    finalAmount = round(base - discountAmt);
                }
            }
            try {
                const inv = await pool.query(
                    `INSERT INTO invoices (student_id, fee_structure_id, course_name, amount, currency, issue_date, due_date,
                        billing_period, status, original_amount, discount_percentage, discount_amount, course_id, grade_id,
                        batch_id, prorated_from)
                     VALUES ($1, NULL, $2, $3, $14, $4, $5, $6, 'pending', $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
                    [student.id, courseName, finalAmount, terms.issueDate, terms.dueDate, billingPeriod, base,
                        discountPct, discountAmt, courseId || null, gradeId || null, batchId || null, terms.proratedFrom, currency]
                );
                created++;
                if (terms.proratedFrom) prorated++;
                newLines.push({ studentId: student.id, studentName: student.name, courseName, amount: finalAmount, dueDate: terms.dueDate, currency });
                console.log(`[MonthlyInvoices] Invoice #${inv.rows[0].id} for ${student.name} (${courseName}) ${billingPeriod}${terms.proratedFrom ? ` pro-rata from ${terms.proratedFrom}` : ''}`);
            } catch (e) {
                if (e.code === '23505') { skipped++; return; } // another run created it first
                throw e;
            }
        };

        // Fees are grade-based only. A student with no grade assigned gets no bill
        // (Fees Management lists them as "Fee not set up").
        let noGrade = 0;
        for (const s of students.rows) {
            const joined = s.date_of_joining ? parseLocalDate(s.date_of_joining) : null;
            if (joined && joined > today) { notYetJoined++; continue; } // not started yet
            // Pro-rata for a student who joins partway through THIS month: bill the
            // remaining days, from the joining date; due the later of the 10th or a week
            // after joining. Everyone else: full month, issued the 1st, due the 10th.
            const joinedThisMonth = joined && joined.getFullYear() === now.getFullYear()
                && joined.getMonth() === now.getMonth() && joined.getDate() > 1;
            let terms;
            if (joinedThisMonth) {
                const weekAfter = new Date(joined.getFullYear(), joined.getMonth(), joined.getDate() + 7);
                terms = {
                    // Full month whatever the joining day (the academy's rule
                    // since Dec 2026: no part-month fees). Only the dates move,
                    // so the bill is not overdue the day it is made.
                    factor: 1,
                    issueDate: toDateStr(joined),
                    dueDate: toDateStr(weekAfter > monthTenth ? weekAfter : monthTenth),
                    proratedFrom: null,
                };
            } else {
                terms = { factor: 1, issueDate: toDateStr(monthFirst), dueDate: toDateStr(monthTenth), proratedFrom: null };
            }
            const gradeFees = gradeFeesByStudent[s.id];
            if (gradeFees && gradeFees.length > 0) {
                for (const gf of gradeFees) {
                    const label = `${gf.course_name || 'Course'} - ${gf.grade_name || 'Grade'}`;
                    // An existing student (joined before this month) whose course
                    // was entered partway through the month — a new course, or a
                    // grade set late — pays the full month for it like everyone
                    // else. Only the dates move: issued the day it was entered and
                    // due a week later, so the bill is not overdue the day it is
                    // made. (The date a course was added is the grade's own date;
                    // the profile's joining date is for the academy as a whole.)
                    let courseTerms = terms;
                    const dayOnly = (v) => { const d = new Date(v); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
                    const addedDay = gf.enrolled_at ? dayOnly(gf.enrolled_at) : null;
                    if (addedDay && addedDay.getFullYear() === now.getFullYear() && addedDay.getMonth() === now.getMonth()
                        && addedDay.getDate() > 1 && (!joined || joined < monthFirst)) {
                        const weekAfter = new Date(addedDay.getFullYear(), addedDay.getMonth(), addedDay.getDate() + 7);
                        courseTerms = {
                            factor: 1,
                            issueDate: toDateStr(addedDay),
                            dueDate: toDateStr(weekAfter > monthTenth ? weekAfter : monthTenth),
                            proratedFrom: null,
                        };
                    }
                    await createLine(s, label, gf.course_id, Number(gf.monthly_fee), gf.grade_id,
                        resolveBatchId(s.id, gf.course_id), courseTerms, String(gf.currency || 'INR').toUpperCase());
                }
            } else {
                noGrade++;
            }
        }

        // One "fees ready" message per family (not one per bill), to the parent.
        if (!past) (async () => {
            try {
                const byContact = new Map();
                for (const line of newLines) {
                    const c = await resolveFeeContact(line.studentId);
                    if (!c) continue;
                    if (!byContact.has(c.userId)) byContact.set(c.userId, { contact: c, lines: [] });
                    byContact.get(c.userId).lines.push(line);
                }
                for (const { contact, lines } of byContact.values()) {
                    const total = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
                    const who = [...new Set(lines.map(l => l.studentName))].join(', ');
                    const due = lines.map(l => l.dueDate).sort()[0];
                    createNotificationForUser(contact.userId, `${billingPeriod} fees ready`,
                        `${money(total, lines[0].currency)} for ${who}. Please pay by ${due}.`, 'Info');
                }
            } catch (e) { console.error('[MonthlyInvoices] fee-ready notify failed:', e.message); }
        })();

        console.log(`[MonthlyInvoices] ${billingPeriod}: created ${created} (${prorated} pro-rata), skipped ${skipped} (existed), ${noGrade} with no grade, ${overseasNoFee} overseas with no fee listed, ${notYetJoined} not yet joined.`);
        return { billingPeriod, created, prorated, skipped, noGrade, overseasNoFee, notYetJoined };
    };

    // Office: a student attended an EARLIER month but was never billed for it
    // (added late, grade set after the month ended) and the family already paid
    // by hand. Creates that month's bill and records it paid in one step, with
    // no message to the family — they see only a paid bill and receipt. If the
    // payment cannot be recorded, the new bill is removed again, so the family
    // never has an unpaid bill (or a reminder) for it.
    app.post('/api/fees/record-past-month', ensureAdmin, async (req, res) => {
        try {
            const studentId = Number(req.body?.student_id);
            const method = String(req.body?.method || 'Cash').toLowerCase() === 'upi' ? 'UPI' : 'Cash';
            const note = String(req.body?.note || '').trim().slice(0, 200);
            const m = String(req.body?.period || '').match(/^([A-Za-z]+) (\d{4})$/);
            const monthIdx = m ? MONTH_NAMES.findIndex(n => n.toLowerCase() === m[1].toLowerCase()) : -1;
            if (!studentId || monthIdx < 0) return res.status(400).json({ message: 'Student and month are required.' });
            const first = new Date(Number(m[2]), monthIdx, 1);
            const { date: todayIst } = istNow();
            const thisMonth = new Date(Number(todayIst.slice(0, 4)), Number(todayIst.slice(5, 7)) - 1, 1);
            if (first >= thisMonth) return res.status(400).json({ message: 'This is for an earlier month only. This month is billed automatically.' });
            const period = `${MONTH_NAMES[monthIdx]} ${m[2]}`;
            const before = new Set((await pool.query('SELECT id FROM invoices WHERE student_id = $1 AND billing_period = $2', [studentId, period])).rows.map(r => r.id));
            const r = await generateMonthlyInvoices(studentId, first);
            const created = (await pool.query(
                'SELECT id FROM invoices WHERE student_id = $1 AND billing_period = $2 AND charge_id IS NULL ORDER BY id', [studentId, period]))
                .rows.map(x => x.id).filter(id => !before.has(id));
            if (!created.length) {
                const why = r.noGrade ? 'they have no grade set (the grade sets the fee)'
                    : r.notYetJoined ? 'their joining date is after that month'
                    : r.skipped ? 'a bill for that month already exists'
                    : r.overseasNoFee ? 'no overseas fee is listed for their course'
                    : 'they are not an active student';
                return res.status(422).json({ message: `Nothing recorded: ${why}.` });
            }
            try {
                const result = await recordPayments({
                    invoiceIds: created, method,
                    collectedBy: { id: req.session.user.id, name: req.session.user.name || 'Admin' },
                    notes: note || `Collected before it was billed (${period})`,
                    notify: false,
                });
                const total = (await pool.query('SELECT COALESCE(SUM(amount), 0) AS t FROM invoices WHERE id = ANY($1::int[])', [created])).rows[0].t;
                console.log(`[Past month] ${req.session.user.name || 'Admin'} recorded ${period} as paid for student ${studentId}: ${created.length} bill(s), receipt ${result?.receiptNumber || result?.receipt_number || ''}`);
                return res.json({ ok: true, bills: created.length, total: Number(total), receipt_number: result?.receiptNumber || result?.receipt_number || null,
                    message: `${period}: ${created.length} bill${created.length === 1 ? '' : 's'} recorded as paid (${method}).` });
            } catch (e) {
                await pool.query('DELETE FROM invoices WHERE id = ANY($1::int[]) AND LOWER(COALESCE(status, \'\')) <> \'paid\'', [created]);
                throw e;
            }
        } catch (error) {
            console.error('Error recording past month:', error);
            res.status(error.status || 500).json({ message: error.status ? error.message : 'Server error recording the past month.' });
        }
    });

    // Manual trigger so an admin can generate this month's invoices on demand.
    app.post('/api/admin/generate-monthly-invoices', ensureAdmin, async (req, res) => {
        try {
            const result = await generateMonthlyInvoices();
            res.json({ message: 'Monthly invoices generated.', ...result });
        } catch (error) {
            console.error('Error generating monthly invoices:', error);
            res.status(500).json({ message: 'Server error generating monthly invoices.' });
        }
    });

    // Manual trigger so an admin can fire the reminder run on demand.
    app.post('/api/admin/run-fee-reminders', ensureAdmin, async (req, res) => {
        try {
            const result = await runFeeReminders();
            res.json({ message: 'Fee reminders processed.', ...result });
        } catch (error) {
            console.error('Error running fee reminders:', error);
            res.status(500).json({ message: 'Server error running fee reminders.' });
        }
    });

    // Health check endpoint
    app.get('/api/health', (req, res) => {
        res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
    });

    // Check if email exists (for registration validation)
    app.post('/api/check-email', async (req, res) => {
        try {
            const { email } = req.body;
            if (!email) {
                return res.status(400).json({ message: 'Email is required.' });
            }

            const normalizedEmail = email.toLowerCase().trim();
            const result = await pool.query(
                'SELECT id FROM users WHERE email = $1 AND is_deleted = false LIMIT 1',
                [normalizedEmail]
            );

            res.json({ exists: result.rows.length > 0 });
        } catch (error) {
            console.error('Error checking email:', error);
            res.status(500).json({ message: 'Server error checking email.' });
        }
    });

    // --- API Routes ---
    // Family sign-up from the website: one call makes the family's login and
    // every learner, so a half-made family is impossible. A parent registering
    // children gets a Parent login with each child as a Student under it; an
    // adult learning themselves is the Student login (any other learners are
    // their children). Children sign in through the family's phone number.
    // A family edits its own details from the app: a child's or the parent's
    // name, date of birth, gender, school, standard, guardian name, address,
    // and the family email. The phone number is the login and stays with the
    // academy, as do class preference, courses, grades, batches and fees.
    const FAMILY_EDITABLE = {
        name: 'text', dob: 'date', sex: 'text', school_name: 'text', standard: 'text',
        father_name: 'text', mother_name: 'text', address: 'text',
    };
    // ---- Leave requests ------------------------------------------------------
    // A family asks for a child's leave, a teacher for her own. The admin
    // decides any request; a teacher decides her own students' requests.
    const LEAVE_SELECT = `
        SELECT l.*, to_char(l.from_date, 'YYYY-MM-DD') AS from_date, to_char(l.to_date, 'YYYY-MM-DD') AS to_date,
               COALESCE(u.display_name, u.name) AS person_name, u.role AS person_role, u.photo_url AS person_photo,
               COALESCE(r.display_name, r.name) AS requested_by_name,
               (SELECT string_agg(b.batch_name, ', ' ORDER BY b.batch_name) FROM batches b
                 WHERE (l.kind = 'student' AND l.user_id = ANY(COALESCE(b.student_ids, ARRAY[]::int[])))
                    OR (l.kind = 'teacher' AND b.teacher_id = l.user_id)) AS batch_names
          FROM leave_requests l
          JOIN users u ON u.id = l.user_id
          LEFT JOIN users r ON r.id = l.requested_by`;
    const leaveDays = (a, b) => Math.round((new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 86400000) + 1;
    const leaveTeacherIds = async (studentId) => (await pool.query(
        `SELECT DISTINCT teacher_id FROM batches WHERE teacher_id IS NOT NULL AND $1 = ANY(COALESCE(student_ids, ARRAY[]::int[]))`, [studentId]))
        .rows.map(r => Number(r.teacher_id));
    // Who may approve or decline: the admin, or (student leave) a teacher of one of the student's batches.
    const canDecideLeave = async (req, row) => {
        if (isAdminUser(req) || req.session.user.is_super_admin === true) return true;
        if (row.kind !== 'student') return false;
        const mine = await teacherIdsFor(req);
        const theirs = await leaveTeacherIds(row.user_id);
        return theirs.some(t => mine.includes(t));
    };

    app.post('/api/leave-requests', ensureAuthenticated, async (req, res) => {
        try {
            const me = req.session.user;
            const { from_date, to_date } = req.body || {};
            const reason = String(req.body?.reason || '').trim().slice(0, 300);
            const studentId = req.body?.student_id ? Number(req.body.student_id) : null;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from_date || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(to_date || ''))) {
                return res.status(400).json({ message: 'Choose the first and last day of leave.' });
            }
            if (to_date < from_date) return res.status(400).json({ message: 'The last day cannot be before the first day.' });
            if (to_date < todayIso()) return res.status(400).json({ message: 'Leave in the past cannot be requested.' });
            if (!reason) return res.status(400).json({ message: 'Please give a reason.' });
            let kind, userId;
            if (studentId) {
                const { studentIds } = await householdFor(req);
                if (!isAdminUser(req) && !studentIds.map(Number).includes(studentId)) return res.status(403).json({ message: 'Not a student of your family.' });
                kind = 'student'; userId = studentId;
            } else if (String(me.role || '').toLowerCase() === 'teacher') {
                kind = 'teacher'; userId = Number(me.id);
            } else if (req.body?.teacher_id && isAdminUser(req)) {
                kind = 'teacher'; userId = Number(req.body.teacher_id);
            } else return res.status(400).json({ message: 'Choose which student the leave is for.' });
            const overlap = (await pool.query(
                `SELECT 1 FROM leave_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND from_date <= $3 AND to_date >= $2 LIMIT 1`,
                [userId, from_date, to_date])).rows.length;
            if (overlap) return res.status(409).json({ message: 'There is already a leave request covering these days.' });
            const row = (await pool.query(
                `INSERT INTO leave_requests (kind, user_id, requested_by, from_date, to_date, reason) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
                [kind, userId, me.id, from_date, to_date, reason])).rows[0];
            const full = (await pool.query(`${LEAVE_SELECT} WHERE l.id = $1`, [row.id])).rows[0];
            res.status(201).json(full);
            // Tell the people who decide.
            try {
                const days = leaveDays(from_date, to_date);
                const when = from_date === to_date ? niceDay(from_date) : `${niceDay(from_date)} – ${niceDay(to_date)} (${days} days)`;
                const text = `${full.person_name}${full.batch_names ? ` (${full.batch_names})` : ''}: leave ${when}. Reason: ${reason}`;
                for (const a of await getActiveAdmins()) if (String(a.id) !== String(me.id)) createNotificationForUser(a.id, kind === 'teacher' ? 'Teacher leave request' : 'Leave request', text, 'Info', 'admin');
                if (kind === 'student') for (const t of await leaveTeacherIds(userId)) if (String(t) !== String(me.id)) createNotificationForUser(t, 'Leave request', text, 'Info', 'leave.request');
            } catch (e) { console.error('[Leave] notify failed:', e.message); }
        } catch (error) {
            console.error('Error creating leave request:', error);
            res.status(500).json({ message: 'Server error sending the leave request.' });
        }
    });

    // Admins: everything. Teachers: their own, plus their students'. Families: their children's.
    app.get('/api/leave-requests', ensureAuthenticated, async (req, res) => {
        try {
            const me = req.session.user;
            const status = String(req.query.status || '').toLowerCase();
            const where = [];
            const params = [];
            if (status && status !== 'all') { params.push(status); where.push(`l.status = $${params.length}`); }
            if (!isAdminUser(req) && me.is_super_admin !== true) {
                const { studentIds } = await householdFor(req);
                const teacherIds = await teacherIdsFor(req);
                const isTeacher = String(me.role || '').toLowerCase() === 'teacher' || teacherIds.length > 1;
                params.push(studentIds.map(Number)); const sIdx = params.length;
                if (isTeacher) {
                    // Every parameter must be used, or Postgres cannot type it.
                    params.push(teacherIds); const tIdx = params.length;
                    where.push(`(l.user_id = ANY($${sIdx}::int[]) OR l.user_id = ANY($${tIdx}::int[]) OR l.requested_by = ${Number(me.id)}
                        OR (l.kind = 'student' AND EXISTS (SELECT 1 FROM batches b WHERE b.teacher_id = ANY($${tIdx}::int[]) AND l.user_id = ANY(COALESCE(b.student_ids, ARRAY[]::int[])))))`);
                } else {
                    where.push(`(l.user_id = ANY($${sIdx}::int[]) OR l.requested_by = ${Number(me.id)})`);
                }
            }
            const rows = (await pool.query(`${LEAVE_SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
                ORDER BY (l.status = 'pending') DESC, l.from_date DESC, l.id DESC LIMIT 300`, params)).rows;
            const out = [];
            for (const r of rows) {
                out.push({ ...r, days: leaveDays(r.from_date, r.to_date),
                    mine: Number(r.requested_by) === Number(me.id) || Number(r.user_id) === Number(me.id),
                    can_decide: r.status === 'pending' && Number(r.user_id) !== Number(me.id) && await canDecideLeave(req, r) });
            }
            res.json(out);
        } catch (error) {
            console.error('Error listing leave requests:', error);
            res.status(500).json({ message: 'Server error listing leave requests.' });
        }
    });

    app.post('/api/leave-requests/:id/decide', ensureAuthenticated, async (req, res) => {
        try {
            const action = String(req.body?.action || '');
            const note = String(req.body?.note || '').trim().slice(0, 300);
            if (!['approve', 'reject'].includes(action)) return res.status(400).json({ message: 'Approve or decline.' });
            const row = (await pool.query(`${LEAVE_SELECT} WHERE l.id = $1`, [req.params.id])).rows[0];
            if (!row) return res.status(404).json({ message: 'Leave request not found.' });
            if (row.status !== 'pending') return res.status(409).json({ message: `This request is already ${row.status}.` });
            if (Number(row.user_id) === Number(req.session.user.id)) return res.status(403).json({ message: 'You cannot decide your own leave.' });
            if (!(await canDecideLeave(req, row))) return res.status(403).json({ message: 'Only the admin or the student\'s teacher can decide this.' });
            const status = action === 'approve' ? 'approved' : 'rejected';
            await pool.query(
                `UPDATE leave_requests SET status = $1, decided_by = $2, decided_by_name = $3, decided_at = NOW(), decision_note = $4 WHERE id = $5`,
                [status, req.session.user.id, req.session.user.name || 'Admin', note || null, row.id]);
            res.json({ ...row, status, decided_by_name: req.session.user.name || 'Admin', decision_note: note || null });
            try {
                const when = row.from_date === row.to_date ? niceDay(row.from_date) : `${niceDay(row.from_date)} – ${niceDay(row.to_date)}`;
                const title = status === 'approved' ? 'Leave approved' : 'Leave not approved';
                const text = `${row.person_name}'s leave ${when} was ${status === 'approved' ? 'approved' : 'declined'} by ${req.session.user.name || 'the academy'}${note ? `: ${note}` : '.'}`;
                if (row.kind === 'student') await notifyAboutStudent(row.user_id, title, text, 'leave.decision');
                else createNotificationForUser(row.user_id, title, text, status === 'approved' ? 'Success' : 'Warning', 'leave.decision');
                if (Number(row.requested_by) !== Number(row.user_id) && row.kind === 'teacher') createNotificationForUser(row.requested_by, title, text, 'Info', 'leave.decision');
                // A teacher's approved leave: the office must arrange her classes.
                if (row.kind === 'teacher' && status === 'approved') {
                    for (const a of await getActiveAdmins()) if (String(a.id) !== String(req.session.user.id)) createNotificationForUser(a.id, 'Teacher on leave', `${row.person_name} is on leave ${when}${row.batch_names ? ` — classes: ${row.batch_names}` : ''}. Arrange a substitute or call the classes off.`, 'Warning', 'admin');
                }
            } catch (e) { console.error('[Leave] decision notify failed:', e.message); }
        } catch (error) {
            console.error('Error deciding leave request:', error);
            res.status(500).json({ message: 'Server error saving the decision.' });
        }
    });

    app.post('/api/leave-requests/:id/cancel', ensureAuthenticated, async (req, res) => {
        try {
            const row = (await pool.query('SELECT * FROM leave_requests WHERE id = $1', [req.params.id])).rows[0];
            if (!row) return res.status(404).json({ message: 'Leave request not found.' });
            const me = req.session.user;
            const own = Number(row.requested_by) === Number(me.id) || Number(row.user_id) === Number(me.id);
            if (!own && !isAdminUser(req)) return res.status(403).json({ message: 'Not your request.' });
            if (!['pending', 'approved'].includes(row.status)) return res.status(409).json({ message: `This request is already ${row.status}.` });
            await pool.query(`UPDATE leave_requests SET status = 'cancelled' WHERE id = $1`, [row.id]);
            res.json({ ok: true });
        } catch (error) {
            console.error('Error cancelling leave request:', error);
            res.status(500).json({ message: 'Server error cancelling the request.' });
        }
    });

    // A family reads one of its own members (the signed-in account included),
    // with the family email, for the Profile screen.
    app.get('/api/household/members/:id', ensureAuthenticated, async (req, res) => {
        try {
            const id = Number(req.params.id);
            const { memberIds } = await householdFor(req);
            if (!memberIds.map(Number).includes(id)) return res.status(403).json({ message: 'Not a member of your family.' });
            const row = (await pool.query('SELECT * FROM users WHERE id = $1 AND is_deleted = false', [id])).rows[0];
            if (!row) return res.status(404).json({ message: 'Member not found.' });
            const u = (await attachContactEmails([parseUserData(row)]))[0];
            delete u.password;
            res.json(u);
        } catch (error) {
            console.error('Error reading family member:', error);
            res.status(500).json({ message: 'Server error reading the details.' });
        }
    });

    app.put('/api/household/members/:id', ensureAuthenticated, async (req, res) => {
        try {
            const id = Number(req.params.id);
            const { memberIds } = await householdFor(req);
            if (!memberIds.map(Number).includes(id)) return res.status(403).json({ message: 'Not a member of your family.' });
            // Email: a child's own address is a stand-in, so the family's address
            // goes on the login that carries it (the parent, else the main login
            // on this phone, else the member itself). Must not belong to anyone else.
            if (req.body?.email !== undefined && String(req.body.email || '').trim()) {
                const email = String(req.body.email).trim().toLowerCase();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'That email does not look right.' });
                const member = (await pool.query('SELECT id, email, parent_id, contact_number FROM users WHERE id = $1', [id])).rows[0];
                let loginId = id;
                if (member && isPlaceholderEmail(member.email)) {
                    const parent = member.parent_id
                        ? (await pool.query('SELECT id FROM users WHERE id = $1 AND is_deleted = false', [member.parent_id])).rows[0] : null;
                    const main = !parent && member.contact_number ? (await pool.query(
                        `SELECT id FROM users WHERE is_deleted = false AND contact_number = $1 AND id <> $2
                          ORDER BY is_primary DESC NULLS LAST, (email NOT ILIKE '%.nadanaloga.local') DESC, id LIMIT 1`,
                        [member.contact_number, id])).rows[0] : null;
                    loginId = (parent || main || member).id;
                }
                const taken = (await pool.query('SELECT id FROM users WHERE lower(email) = $1 AND id <> $2 AND is_deleted = false', [email, loginId])).rows[0];
                if (taken) return res.status(409).json({ message: 'That email is already used by another account.' });
                await pool.query('UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2', [email, loginId]);
            }
            const sets = [], vals = [];
            const add = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
            for (const [key, type] of Object.entries(FAMILY_EDITABLE)) {
                if (req.body?.[key] === undefined) continue;
                let v = req.body[key];
                if (v === null || v === '') v = null;
                else if (type === 'date') {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return res.status(400).json({ message: 'Date of birth must be a date.' });
                } else v = String(v).trim().slice(0, key === 'address' ? 500 : 120);
                if (key === 'name') {
                    if (!v) return res.status(400).json({ message: 'Name cannot be empty.' });
                    add('display_name', v);
                }
                add(key, v);
            }
            if (!sets.length) {
                if (req.body?.email) return res.json({ id, email: String(req.body.email).trim().toLowerCase() });
                return res.status(400).json({ message: 'Nothing to update.' });
            }
            vals.push(id);
            const row = (await pool.query(
                `UPDATE users SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} AND is_deleted = false
                 RETURNING id, name, display_name, role, to_char(dob, 'YYYY-MM-DD') AS dob, sex, school_name, standard, father_name, address, class_preference`,
                vals)).rows[0];
            if (!row) return res.status(404).json({ message: 'Member not found.' });
            res.json(row);
        } catch (error) {
            console.error('Error updating family member:', error);
            res.status(500).json({ message: 'Server error saving the details.' });
        }
    });

    app.post('/api/register-family', async (req, res) => {
        const body = req.body || {};
        const g = body.guardian || {};
        const learners = Array.isArray(body.learners) ? body.learners : [];
        const name = String(g.name || '').trim();
        const email = String(g.email || '').trim().toLowerCase();
        const phone = String(g.phone || '').trim();
        const password = String(g.password || '');
        const selfLearner = g.self_learner === true;
        const phoneDigits = phone.replace(/\D/g, '');
        if (name.length < 2) return res.status(400).json({ message: 'Please enter your name.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Please enter a valid email address.' });
        if (phoneDigits.length < 7) return res.status(400).json({ message: 'Please enter a valid phone number.' });
        if (password.length < 6) return res.status(400).json({ message: 'The password needs at least 6 characters.' });
        if (!learners.length) return res.status(400).json({ message: 'Add at least one learner.' });
        for (const [i, l] of learners.entries()) {
            if (!String(l.name || '').trim()) return res.status(400).json({ message: `Please enter learner ${i + 1}'s name.` });
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.dob || ''))) return res.status(400).json({ message: `Please enter ${l.name}'s date of birth.` });
            if (!Array.isArray(l.courses) || !l.courses.length) return res.status(400).json({ message: `Choose at least one course for ${l.name}.` });
        }
        const currency = normalizeCurrency(body.billing_currency);
        const country = String(body.country || '').trim().slice(0, 60);
        try {
            const taken = (await pool.query('SELECT id FROM users WHERE LOWER(email) = $1 AND is_deleted = false LIMIT 1', [email])).rows[0];
            if (taken) return res.status(409).json({ message: 'This email already has an account. Please sign in instead.' });
            const phoneTaken = (await pool.query(`SELECT id FROM users WHERE ${phoneMatchSql('$1')} AND is_deleted = false LIMIT 1`, [phoneDigits])).rows[0];
            if (phoneTaken) return res.status(409).json({ message: 'This phone number already has an account. Please sign in with it; you can add another child from your profile.' });

            const client = await pool.connect();
            let loginUser, created = [];
            try {
                await client.query('BEGIN');
                const year = new Date().getFullYear();
                const hash = await bcrypt.hash(password, 10);
                const today = new Date().toISOString().slice(0, 10);
                const nextUserId = () => nextFreeUserId(client);
                const modeOf = (l) => (String(l.mode || '') === 'academy' ? 'Offline' : 'Online');
                const notes = [`Registered on the website ${today}`, country ? `Country: ${country}` : ''].filter(Boolean).join(' · ');
                const insert = async (u) => {
                    const uid = await nextUserId();
                    // A child has no address of their own: a stand-in login address
                    // from their id (they sign in through the family's phone number).
                    u.email = u.email || `${uid.toLowerCase()}@child.nadanaloga.local`;
                    const r = await client.query(
                        `INSERT INTO users (name, email, password, role, status, class_preference, dob, contact_number, date_of_joining,
                                            courses, father_name, user_id, preferred_location_id, parent_id, display_name, is_primary,
                                            must_change_password, billing_currency, notes, registered_via)
                         VALUES ($1,$2,$3,$4,'pending',$5,$6,$7,$8,$9,$10,$11,$12,$13,$17,$14,false,$15,$16,'website') RETURNING id, user_id, name, email`,
                        [u.name, u.email, hash, u.role, u.mode, u.dob || null, phone, today, JSON.stringify(u.courses || []),
                         u.father_name || null, uid, u.location_id || null, u.parent_id || null, u.is_primary, currency, notes, u.name]);
                    return r.rows[0];
                };
                if (selfLearner) {
                    const me = learners[0];
                    loginUser = await insert({ name, email, role: 'Student', mode: modeOf(me), dob: me.dob, courses: me.courses,
                        location_id: me.location_id, is_primary: true });
                    created.push({ ...loginUser, courses: me.courses });
                    for (const l of learners.slice(1)) {
                        const c = await insert({ name: String(l.name).trim(), email: null, role: 'Student', mode: modeOf(l), dob: l.dob, courses: l.courses,
                            location_id: l.location_id, parent_id: loginUser.id, father_name: name, is_primary: false });
                        created.push({ ...c, courses: l.courses });
                    }
                } else {
                    loginUser = await insert({ name, email, role: 'Parent', mode: modeOf(learners[0]), is_primary: true });
                    for (const l of learners) {
                        const c = await insert({ name: String(l.name).trim(), email: null, role: 'Student', mode: modeOf(l), dob: l.dob, courses: l.courses,
                            location_id: l.location_id, parent_id: loginUser.id, father_name: name, is_primary: false });
                        created.push({ ...c, courses: l.courses });
                    }
                }
                await client.query('COMMIT');
            } catch (e) {
                await client.query('ROLLBACK');
                throw e;
            } finally { client.release(); }

            res.status(201).json({ ok: true, login: email, phone, user_id: loginUser.user_id, pending: true,
                learners: created.map(c => ({ id: c.id, name: c.name })) });
            try { for (const a of await getActiveAdmins()) createNotificationForUser(a.id, 'New sign-up to review', `${name} (${phone}${country ? `, ${country}` : ''}) registered on the website: ${created.map(c => c.name).join(', ')}. Approve or remove it under Students → Awaiting approval.`, 'Info', 'admin'); } catch (e) { console.error('[Register] admin notify failed:', e.message); }

            // Welcome the family and tell the admins (both obey Admin -> Notifications).
            try {
                const who = created.map(c => `${c.name} (${(c.courses || []).join(', ')})`).join('; ');
                createNotificationForUser(loginUser.id, 'Welcome to Nadanaloga Academy!',
                    `Thank you for registering. We will contact you shortly to arrange a free demo class and timings for ${created.map(c => c.name).join(', ')}.`,
                    'Success', 'registration.welcome');
                for (const a of await getActiveAdmins()) {
                    createNotificationForUser(a.id, 'New registration', `${name} (${phone}${country ? `, ${country}` : ''}) registered: ${who}.`, 'Info', 'admin');
                }
            } catch (e) { console.error('[Register] notify failed:', e.message); }
        } catch (error) {
            console.error('Error registering family:', error);
            res.status(500).json({ message: 'Server error creating your account. Please try again.' });
        }
    });

    app.post('/api/register', async (req, res) => {
        try {
            const { password, ...userData } = req.body;
            if (!userData.email) return res.status(400).json({ message: 'Email is required.' });
            // Admin accounts are made by the super admin only (Admin → Staff
            // admins). This endpoint is public — families sign up through it —
            // so a request for an admin role from anyone else is refused, and
            // nobody can make themselves super admin.
            delete userData.is_super_admin;
            if (String(userData.role || '').trim().toLowerCase() === 'admin' && req.session?.user?.is_super_admin !== true) {
                return res.status(403).json({ message: 'Admin accounts are created by the super admin only.' });
            }
            // A family registering a student itself must give the date of birth
            // (older app versions had no field for it).
            const selfRole = String(userData.role || 'Student').trim().toLowerCase();
            if (!isAdminUser(req) && selfRole === 'student' && !/^\d{4}-\d{2}-\d{2}/.test(String(userData.dob || ''))) {
                return res.status(400).json({ message: "Please enter the student's date of birth. If there is no date of birth box, update the Nadanaloga app, or register on nadanaloga.com/register." });
            }
            // A family registering itself (app or website) with a phone number the
            // academy already has: that is an existing family, not a new one —
            // send them to sign in instead of making a duplicate student. The
            // office (an admin session) may still add a sibling on the same number.
            const selfPhone = String(userData.contact_number || userData.contactNumber || '').replace(/\D/g, '');
            if (!isAdminUser(req) && selfPhone.length >= 7) {
                const existing = (await pool.query(
                    `SELECT id, COALESCE(display_name, name) AS name FROM users WHERE ${phoneMatchSql('$1')} AND is_deleted = false LIMIT 1`, [selfPhone])).rows[0];
                if (existing) {
                    return res.status(409).json({
                        message: 'This phone number already has an account with Nadanaloga. Please sign in with your phone number (password nadanaloga123 if you have not changed it), or call the office to reset it.',
                        existing_account: true,
                    });
                }
            }
            
            const normalizedEmail = userData.email.toLowerCase();
            
            const existingUserResult = await pool.query('SELECT id, is_deleted, role, is_super_admin FROM users WHERE email = $1', [normalizedEmail]);
            if (existingUserResult.rows.length > 0) {
                const existingUser = existingUserResult.rows[0];
                if (existingUser.is_deleted) {
                    // Re-activate soft-deleted user: update their data and un-delete
                    if (!password) return res.status(400).json({ message: 'Password is required.' });
                    const hashedPassword = await bcrypt.hash(password, 10);
                    if (normalizedEmail === 'admin@nadanaloga.com') userData.role = 'Admin';
                    const result = await pool.query(
                        `UPDATE users SET name=$1, password=$2, role=$3, class_preference=$4, photo_url=$5, dob=$6, sex=$7, contact_number=$8, address=$9, date_of_joining=$10, courses=$11, father_name=$12, standard=$13, school_name=$14, grade=$15, notes=$16, course_expertise=$17, educational_qualifications=$18, employment_type=$19, is_deleted=false, preferred_location_id=$20, parent_id=$21, display_name=$22, is_primary=$23 WHERE id=$24 RETURNING *`,
                        [
                            userData.name, hashedPassword, userData.role || 'Student',
                            userData.class_preference || userData.classPreference,
                            userData.photo_url || userData.photoUrl,
                            userData.dob, userData.sex,
                            userData.contact_number || userData.contactNumber,
                            userData.address,
                            userData.date_of_joining || userData.dateOfJoining,
                            JSON.stringify(userData.courses || []),
                            userData.father_name || userData.fatherName,
                            userData.standard,
                            userData.school_name || userData.schoolName,
                            userData.grade, userData.notes,
                            JSON.stringify(userData.course_expertise || userData.courseExpertise || []),
                            userData.educational_qualifications || userData.educationalQualifications,
                            userData.employment_type || userData.employmentType,
                            userData.preferred_location_id || userData.preferredLocationId || null,
                            userData.parent_id || userData.parentId || null,
                            userData.display_name || userData.displayName || userData.name,
                            userData.is_primary !== undefined ? userData.is_primary : (userData.isPrimary !== undefined ? userData.isPrimary : true),
                            existingUser.id
                        ]
                    );
                    const reactivatedUser = result.rows[0];
                    const parsedUser = {
                        ...reactivatedUser,
                        courses: safeJsonArray(reactivatedUser.courses),
                        course_expertise: safeJsonArray(reactivatedUser.course_expertise)
                    };
                    delete parsedUser.password;
                    return res.status(201).json(parsedUser);
                }
                // A staff (admin) login's email: never file a student under it —
                // the student would become the admin's "child" and the family's
                // fee messages would go to the admin.
                if (String(existingUser.role || '').toLowerCase() === 'admin' || existingUser.is_super_admin === true) {
                    return res.status(409).json({ message: "That email belongs to a staff (admin) login. Use the family's own email, or leave it for the family to add later." });
                }
                // Email already belongs to an active account → attach this person
                // as a linked family profile (shared single login) rather than
                // rejecting, so a teacher + her children / a parent + multiple
                // students can all share one email.
                try {
                    const linked = await createLinkedFamilyProfile(existingUser.id, { ...userData });
                    const linkedVia = isAdminUser(req) || req.session?.user?.is_super_admin === true ? 'admin' : (clientOf(req) === 'website' ? 'website' : 'app');
                    await pool.query('UPDATE users SET registered_via = $1, registered_by = $2 WHERE id = $3', [linkedVia, linkedVia === 'admin' ? req.session.user.id : null, linked.id]);
                    if (linkedVia !== 'admin' && String(linked.role || '').toLowerCase() === 'student') {
                        await pool.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [linked.id]);
                        linked.status = 'pending';
                        await announceSignup(linked, linkedVia);
                    }
                    await assignCourseGradesForStudent(linked.id, userData.course_grades || userData.courseGrades);
                    const linkedMother = String(userData.mother_name || userData.motherName || '').trim();
                    if (linkedMother) await pool.query('UPDATE users SET mother_name = $1 WHERE id = $2', [linkedMother.slice(0, 255), linked.id]);
                    if (String(linked.role || '').toLowerCase() === 'student') await billStudentNow(linked.id);
                    const parsedLinked = {
                        ...linked,
                        courses: safeJsonArray(linked.courses),
                        course_expertise: safeJsonArray(linked.course_expertise)
                    };
                    delete parsedLinked.password;
                    return res.status(201).json(parsedLinked);
                } catch (attachErr) {
                    console.error('[Register] Failed to attach to family:', attachErr.message);
                    return res.status(409).json({ message: 'This email is already registered. Please try logging in.' });
                }
            }

            if (normalizedEmail === 'admin@nadanaloga.com') {
                userData.role = 'Admin';
            }
            if (!password) return res.status(400).json({ message: 'Password is required.' });

            const hashedPassword = await bcrypt.hash(password, 10);

            // Generate user_id (NDA-YYYY-XXXX)
            const generatedUserId = await nextFreeUserId();

            const result = await pool.query(
                'INSERT INTO users (name, email, password, role, class_preference, photo_url, dob, sex, contact_number, address, date_of_joining, courses, father_name, standard, school_name, grade, notes, course_expertise, educational_qualifications, employment_type, user_id, preferred_location_id, parent_id, display_name, is_primary) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25) RETURNING *',
                [
                    userData.name, normalizedEmail, hashedPassword, userData.role || 'Student',
                    userData.class_preference || userData.classPreference,
                    userData.photo_url || userData.photoUrl,
                    userData.dob, userData.sex,
                    userData.contact_number || userData.contactNumber,
                    userData.address,
                    userData.date_of_joining || userData.dateOfJoining,
                    JSON.stringify(userData.courses || []),
                    userData.father_name || userData.fatherName,
                    userData.standard,
                    userData.school_name || userData.schoolName,
                    userData.grade, userData.notes,
                    JSON.stringify(userData.course_expertise || userData.courseExpertise || []),
                    userData.educational_qualifications || userData.educationalQualifications,
                    userData.employment_type || userData.employmentType,
                    generatedUserId,
                    userData.preferred_location_id || userData.preferredLocationId || null,
                    userData.parent_id || userData.parentId || null,
                    userData.display_name || userData.displayName || userData.name,
                    userData.is_primary !== undefined ? userData.is_primary : (userData.isPrimary !== undefined ? userData.isPrimary : true)
                ]
            );

            // Parse JSON fields before returning
            const newUser = result.rows[0];
            // Families and teachers made by the office start on the default
            // password and are asked to set their own at first sign-in.
            if (String(newUser.role || '').toLowerCase() !== 'admin') {
                await pool.query('UPDATE users SET must_change_password = true WHERE id = $1', [newUser.id]);
            }
            // Who made this account: the office, or the family itself (app / website).
            const via = isAdminUser(req) || req.session?.user?.is_super_admin === true ? 'admin' : (clientOf(req) === 'website' ? 'website' : 'app');
            await pool.query('UPDATE users SET registered_via = $1, registered_by = $2 WHERE id = $3', [via, via === 'admin' ? req.session.user.id : null, newUser.id]);
            // A family registering itself waits for the office's approval before it can sign in.
            if (via !== 'admin' && String(newUser.role || '').toLowerCase() !== 'teacher') {
                await pool.query(`UPDATE users SET status = 'pending' WHERE id = $1`, [newUser.id]);
                newUser.status = 'pending';
                await announceSignup(newUser, via);
            }

            // Set super admin for primary admin email
            if (normalizedEmail === 'admin@nadanaloga.com') {
                await pool.query('UPDATE users SET is_super_admin = true WHERE id = $1', [newUser.id]);
                newUser.is_super_admin = true;
            }

            // Admin may assign a grade per course at registration time.
            await assignCourseGradesForStudent(newUser.id, userData.course_grades || userData.courseGrades);
            const motherName = String(userData.mother_name || userData.motherName || '').trim();
            if (motherName) await pool.query('UPDATE users SET mother_name = $1 WHERE id = $2', [motherName.slice(0, 255), newUser.id]);
            if (String(newUser.role || '').toLowerCase() === 'student') await billStudentNow(newUser.id);

            const parsedUser = {
                ...newUser,
                courses: safeJsonArray(newUser.courses),
                course_expertise: safeJsonArray(newUser.course_expertise)
            };
            delete parsedUser.password;

            // Create in-app notifications server-side
            // Note: type must be one of 'Info','Warning','Success','Error' due to DB CHECK constraint
            try {
                // Notification for the new user
                // Through the dispatcher, so Admin -> Notification settings apply
                // (an admin adding a family must not message them while it's off).
                createNotificationForUser(newUser.id, 'Welcome to Nadanaloga Academy!',
                    `Registration successful for ${userData.name}. Your application is being reviewed by our admin team.`,
                    'Success', 'registration.welcome');

                // Notification for admin(s)
                const admins = await pool.query(`SELECT id FROM users WHERE role = 'Admin' AND is_deleted = false`);
                for (const admin of admins.rows) {
                    createNotificationForUser(admin.id, 'New Student Registration',
                        `New student ${userData.name} (${normalizedEmail}) has registered. Please review their application.`,
                        'Info', 'registration.new_student');
                }
            } catch (notifError) {
                console.error('Error creating registration notifications:', notifError.message);
            }

            // Email the registrant + admin on EVERY registration path (web, mobile,
            // self-register, admin-add) — sent server-side so it never depends on the client.
            try {
                const coursesList = (safeJsonArray(userData.courses).length > 0)
                    ? safeJsonArray(userData.courses).join(', ')
                    : 'No specific courses selected';
                const welcomeMsg = `Thank you for registering with Nadanaloga Academy!\n\n` +
                    `Your registration has been received:\n\n` +
                    `Name: ${userData.name}\nEmail: ${normalizedEmail}\n` +
                    `Courses: ${coursesList}\nContact: ${userData.contact_number || userData.contactNumber || 'Not provided'}\n\n` +
                    `Our team will review your application and get in touch about class schedules. Welcome to the Nadanaloga family!`;
                sendEmailBackground(normalizedEmail, userData.name || 'Student', 'Welcome to Nadanaloga Academy!', welcomeMsg);

                const adminMsg = `A new ${userData.role || 'Student'} has registered:\n\n` +
                    `Name: ${userData.name}\nEmail: ${normalizedEmail}\n` +
                    `Contact: ${userData.contact_number || userData.contactNumber || 'Not provided'}\n` +
                    `Courses: ${coursesList}\n\nPlease review them in the admin panel.`;
                sendEmailBackground(ADMIN_NOTIFY_EMAIL, 'Admin', 'New Registration - Nadanaloga Academy', adminMsg);
            } catch (mailErr) {
                console.error('[Register] email error:', mailErr.message);
            }

            res.status(201).json(parsedUser);
        } catch (error) {
            console.error('Registration error:', error);
            res.status(500).json({ message: isAdminUser(req)
                ? `Could not save: ${error.detail || error.message || 'server error'}`
                : 'Server error during registration.' });
        }
    });

    // Phone numbers are stored exactly as they were typed ("+91 98765 43210",
    // "098765...", "9876543210"), so an exact digits comparison misses most
    // variants and the user sees "Invalid credentials" with the right password.
    // Compare the LAST 10 DIGITS (the significant part of an Indian mobile
    // number), falling back to an exact match for shorter/odd numbers.
    // `param` is the SQL placeholder holding the digits-only typed number.
    // Hoisted so every query below can use it.
    function phoneMatchSql(param) {
        const digitsOf = `regexp_replace(COALESCE(contact_number, ''), '\\D', '', 'g')`;
        return `((length(${digitsOf}) >= 10 AND length(${param}) >= 10
                  AND right(${digitsOf}, 10) = right(${param}, 10))
                 OR ${digitsOf} = ${param})`;
    }

    // Every switchable profile behind one identity. Identity = the phone number:
    // all non-deleted accounts sharing it (a teacher who is also a student, etc.)
    // plus every child profile linked to any of them. One shared password
    // unlocks the whole set; the app shows a "Continue as…" picker.
    // Hoisted function declaration so both /api/login and /api/switch-profile can use it.
    async function buildProfilesForUser(user) {
        const digits = String(user.contact_number || '').replace(/\D/g, '');
        const cols = 'id, name, display_name, role, photo_url, courses, grade, parent_id, user_id';
        let rows;
        if (digits.length >= 7) {
            rows = (await pool.query(
                `SELECT ${cols} FROM users
                 WHERE is_deleted = false AND (
                    ${phoneMatchSql('$1')}
                    OR parent_id IN (
                        SELECT id FROM users
                        WHERE ${phoneMatchSql('$1')}
                          AND is_deleted = false
                    )
                 )
                 ORDER BY parent_id NULLS FIRST, COALESCE(display_name, name)`,
                [digits]
            )).rows;
        } else {
            // No usable phone on this account: just itself and its own children.
            rows = (await pool.query(
                `SELECT ${cols} FROM users
                 WHERE is_deleted = false AND (id = $1 OR parent_id = $1)
                 ORDER BY parent_id NULLS FIRST, COALESCE(display_name, name)`,
                [user.id]
            )).rows;
        }
        const seen = new Set();
        const profiles = [];
        for (const r of rows) {
            if (seen.has(r.id)) continue;
            seen.add(r.id);
            const role = String(r.role || 'Student');
            profiles.push({
                id: r.id,
                name: r.display_name || r.name,
                role: role.charAt(0).toUpperCase() + role.slice(1).toLowerCase(),
                kind: r.parent_id ? 'child' : 'self',
                photo_url: r.photo_url || null,
                courses: safeJsonArray(r.courses),
                grade: r.grade || null,
                user_id: r.user_id || null,
            });
        }
        return profiles;
    }

    // The household behind the current session: every profile sharing the phone
    // number (the adult's own roles + all children). Computed on demand from the
    // session user — not from ids stored at login — so restored/older sessions
    // work too. Used by the household endpoints and by pay/proof authorization.
    async function householdFor(req) {
        const me = req.session.user;
        const profiles = me ? await buildProfilesForUser(me) : [];
        const students = profiles.filter(p => p.role === 'Student');
        const teacher = profiles.find(p => p.role === 'Teacher' && p.kind === 'self') || null;
        const nameById = {};
        for (const p of profiles) nameById[p.id] = p.name;
        return {
            profiles,
            memberIds: profiles.map(p => p.id),
            studentIds: students.map(p => p.id),
            nameById,
            teacher,
        };
    }

    // One phone number is one household, and a household's teacher teaches from
    // whichever of its logins is signed in (a teacher who is also a parent may
    // land on her parent login): the ids that count as "me, the teacher".
    const teacherIdsFor = async (req) => {
        const me = req.session.user;
        const ids = new Set([Number(me.id)]);
        try { for (const p of (await householdFor(req)).profiles) if (p.role === 'Teacher') ids.add(Number(p.id)); } catch { /* own id only */ }
        return [...ids];
    };
    const teachesBatch = async (req, batch) =>
        isAdminUser(req) || req.session.user.is_super_admin === true
        || (await teacherIdsFor(req)).map(String).includes(String(batch.teacher_id));

    app.post('/api/login', async (req, res) => {
        try {
            const { email, password, identifier } = req.body;
            // Support login by email or userId (identifier field)
            // identifier takes priority; falls back to email for backward compatibility
            const loginId = identifier || email;
            if (!loginId || !password) {
                return res.status(400).json({ message: 'Email/User ID and password are required.' });
            }

            // Detect how the user is logging in: User ID, phone number, or email
            const trimmedLoginId = loginId.trim();
            const phoneDigits = trimmedLoginId.replace(/\D/g, ''); // strip spaces, +, -, ()

            let result;
            if (trimmedLoginId.toUpperCase().startsWith('NDA-')) {
                // Login by user_id
                result = await pool.query('SELECT * FROM users WHERE user_id = $1 AND is_deleted = false', [trimmedLoginId.toUpperCase()]);
            } else if (!trimmedLoginId.includes('@') && /^\d{7,}$/.test(phoneDigits)) {
                // Login by phone number (contact_number). Compare digits-only on both sides so
                // formatting differences (spaces, +91, etc.) don't matter. May return multiple
                // rows when a family shares one phone number — resolved by password below.
                result = await pool.query(
                    `SELECT * FROM users WHERE ${phoneMatchSql('$1')} AND is_deleted = false`,
                    [phoneDigits]
                );
            } else {
                // Login by email
                result = await pool.query('SELECT * FROM users WHERE email = $1 AND is_deleted = false', [trimmedLoginId.toLowerCase()]);
            }

            if (result.rows.length === 0) {
                return res.status(401).json({ message: 'Phone number or password is wrong. Existing families: sign in with the phone number given to the academy; if you have not set a password yet, use nadanaloga123. Still stuck? Call the office — do not register again.' });
            }

            // Find the account whose password matches. With email/user_id this is the single
            // row; with a shared phone number it picks the family member whose password fits.
            // When more than one fits (a teacher who is also the family's parent,
            // both on the default password), take the most capable: admin, then
            // teacher, then parent, then the main login, then a child.
            const matches = [];
            for (const candidate of result.rows) {
                if (await bcrypt.compare(password, candidate.password)) matches.push(candidate);
            }
            const rank = (u) => { const r = String(u.role || '').trim().toLowerCase();
                return u.is_super_admin ? 0 : r === 'admin' ? 1 : r === 'teacher' ? 2 : r === 'parent' ? 3 : u.is_primary ? 4 : 5; };
            matches.sort((a, b) => rank(a) - rank(b) || Number(a.id) - Number(b.id));
            let user = matches[0] || null;
            if (!user) return res.status(401).json({ message: 'Phone number or password is wrong. Existing families: sign in with the phone number given to the academy; if you have not set a password yet, use nadanaloga123. Still stuck? Call the office — do not register again.' });
            // A self-registered family that the office has not approved yet.
            if (String(user.status || '').toLowerCase() === 'pending' && ['student', 'parent'].includes(String(user.role || '').trim().toLowerCase())) {
                return res.status(403).json({ message: 'Thank you for registering. The academy is reviewing your sign-up and will call you; you can sign in once it is approved.' });
            }
            // A staff admin the super admin turned off cannot sign in.
            if (String(user.role || '').trim().toLowerCase() === 'admin' && user.is_super_admin !== true
                && String(user.status || 'active').toLowerCase() !== 'active') {
                return res.status(403).json({ message: 'Your admin access has been turned off. Please contact the academy.' });
            }

            delete user.password;

            // Normalize role to title case (e.g., 'admin' → 'Admin')
            if (user.role) {
                // trim(): a role stored as 'Teacher ' used to come back as
                // 'Teacher ' and fail every exact role comparison in the apps
                // (routing sent the user straight back to the login screen).
                const r = user.role.trim();
                user.role = r.charAt(0).toUpperCase() + r.slice(1).toLowerCase();
            }

            // Parse JSON fields before returning
            const parsedUser = {
                ...user,
                courses: safeJsonArray(user.courses),
                course_expertise: safeJsonArray(user.course_expertise)
            };

            // Fetch any linked child profiles (parent_id = this account). This applies to
            // ANY primary account — a Parent, or a Teacher/Student who is also a parent —
            // so a single login surfaces every profile in the family. Child profiles have
            // no login of their own; they are switched to inside the primary's dashboard.
            const childrenResult = await pool.query(
                'SELECT id, display_name, name, grade, courses, photo_url, status FROM users WHERE parent_id = $1 AND is_deleted = false ORDER BY display_name',
                [parsedUser.id]
            );
            if (childrenResult.rows.length > 0) {
                parsedUser.students = childrenResult.rows.map(child => ({
                    ...child,
                    courses: safeJsonArray(child.courses)
                }));
                console.log(`[Login] Account ${parsedUser.id} (${parsedUser.role}) has ${parsedUser.students.length} linked child profile(s)`);
            }

            // All switchable profiles behind this identity (grouped by phone number).
            // Remembered in the session so /api/switch-profile can only move between
            // profiles this login actually unlocked.
            const profiles = await buildProfilesForUser(parsedUser);
            parsedUser.profiles = profiles;
            req.session.profileIds = profiles.map(p => p.id);
            req.session.profiles = profiles;

            req.session.user = parsedUser;
            req.session.seenAt = Date.now();
            applySessionLength(req, parsedUser);
            res.json(parsedUser);
            pool.query(`UPDATE users SET last_login_at = NOW(), last_login_client = $2, login_count = COALESCE(login_count, 0) + 1 WHERE id = $1`,
                [parsedUser.id, clientOf(req)]).catch(e => console.error('[Login] usage update failed:', e.message));
        } catch (error) {
            console.error('Login error:', error);
            res.status(500).json({ message: 'Server error during login.' });
        }
    });

    // Find account(s) by phone / email / NDA-id (same rules as login).
    const findAccountsByIdentifier = async (identifier) => {
        const id = String(identifier || '').trim();
        const digits = id.replace(/\D/g, '');
        if (id.toUpperCase().startsWith('NDA-')) {
            return (await pool.query('SELECT * FROM users WHERE user_id = $1 AND is_deleted = false', [id.toUpperCase()])).rows;
        } else if (!id.includes('@') && /^\d{7,}$/.test(digits)) {
            return (await pool.query(`SELECT * FROM users WHERE ${phoneMatchSql('$1')} AND is_deleted = false`, [digits])).rows;
        }
        return (await pool.query('SELECT * FROM users WHERE email = $1 AND is_deleted = false', [id.toLowerCase()])).rows;
    };
    // The primary login account for a match (a shared phone can return a family).
    const pickPrimaryAccount = (rows) =>
        rows.find(r => (r.is_primary !== false) && r.email && r.email.includes('@') && !r.email.includes('.nadanaloga.local'))
        || rows.find(r => r.email && r.email.includes('@') && !r.email.includes('.nadanaloga.local'))
        || rows[0];
    const maskEmail = (e) => {
        if (!e || !e.includes('@')) return null;
        const [u, d] = e.split('@');
        return `${u.slice(0, 1)}${'*'.repeat(Math.max(1, u.length - 1))}@${d}`;
    };

    // Step 1: request a reset code (emailed today; WhatsApp/SMS can be added later).
    app.post('/api/forgot-password', async (req, res) => {
        try {
            const { identifier } = req.body;
            if (!identifier) return res.status(400).json({ message: 'Enter your phone number, email, or ID.' });
            const account = pickPrimaryAccount(await findAccountsByIdentifier(identifier));
            if (account && account.email && account.email.includes('@') && !account.email.includes('.nadanaloga.local')) {
                const code = String(Math.floor(100000 + Math.random() * 900000));
                const codeHash = await bcrypt.hash(code, 10);
                const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
                await pool.query('UPDATE password_reset_otps SET used = true WHERE user_id = $1 AND used = false', [account.id]);
                await pool.query(
                    'INSERT INTO password_reset_otps (user_id, code_hash, channel, expires_at) VALUES ($1, $2, $3, $4)',
                    [account.id, codeHash, 'email', expiresAt]
                );
                sendEmailBackground(account.email, account.name || 'there', 'Nadanaloga Password Reset Code',
                    `Your Nadanaloga password reset code is ${code}\n\nThis code expires in 10 minutes. If you did not request a password reset, please ignore this email.`, 'essential');
                return res.json({ success: true, message: 'A reset code has been sent to your email.', channel: 'email', emailHint: maskEmail(account.email) });
            }
            // Don't reveal whether the account exists.
            res.json({ success: true, message: 'If an account exists, a reset code has been sent to its email.', channel: 'email', emailHint: null });
        } catch (error) {
            console.error('forgot-password error:', error);
            res.status(500).json({ message: 'Server error requesting reset code.' });
        }
    });

    // Step 2: verify the code and set a new password.
    app.post('/api/reset-password', async (req, res) => {
        try {
            const { identifier, otp, password } = req.body;
            if (!identifier || !otp || !password) return res.status(400).json({ message: 'Identifier, code and new password are required.' });
            if (String(password).length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters.' });
            const account = pickPrimaryAccount(await findAccountsByIdentifier(identifier));
            if (!account) return res.status(400).json({ message: 'Invalid code or account.' });
            const otpRow = (await pool.query(
                'SELECT * FROM password_reset_otps WHERE user_id = $1 AND used = false AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1',
                [account.id]
            )).rows[0];
            if (!otpRow) return res.status(400).json({ message: 'Code expired or not found. Please request a new one.' });
            if (otpRow.attempts >= 5) return res.status(429).json({ message: 'Too many attempts. Please request a new code.' });
            const ok = await bcrypt.compare(String(otp).trim(), otpRow.code_hash);
            if (!ok) {
                await pool.query('UPDATE password_reset_otps SET attempts = attempts + 1 WHERE id = $1', [otpRow.id]);
                return res.status(400).json({ message: 'Incorrect code.' });
            }
            const hashed = await bcrypt.hash(password, 10);
            await pool.query('UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2', [hashed, account.id]);
            await pool.query('UPDATE password_reset_otps SET used = true WHERE id = $1', [otpRow.id]);
            res.json({ success: true, message: 'Password updated. You can now log in with your new password.' });
        } catch (error) {
            console.error('reset-password error:', error);
            res.status(500).json({ message: 'Server error resetting password.' });
        }
    });

    // --- Owner view ---
    // The owners (users.is_owner) open on a simple overview: money, students,
    // teachers and month-to-month comparison. They can switch to full admin.
    const isOwnerUser = async (req) => {
        const me = req.session.user;
        if (!me) return false;
        const row = (await pool.query('SELECT is_owner FROM users WHERE id = $1', [me.id])).rows[0];
        return row?.is_owner === true;
    };

    app.get('/api/owner/me', ensureAdmin, async (req, res) => {
        try { res.json({ is_owner: await isOwnerUser(req) }); }
        catch (e) { res.json({ is_owner: false }); }
    });

    app.get('/api/owner/overview', ensureAdmin, async (req, res) => {
        try {
            if (!(await isOwnerUser(req)) && req.session.user.is_super_admin !== true) {
                return res.status(403).json({ message: 'The owner view is for the academy owners.' });
            }
            // Twelve months, oldest first. "Received" is money that came in that
            // month (fees and extra bills); "billed" is that month's fee bills.
            const months = (await pool.query(`
                WITH mm AS (
                  SELECT start::date AS start, (start + interval '1 month')::date AS next, to_char(start, 'FMMonth YYYY') AS period
                  FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '23 months', date_trunc('month', CURRENT_DATE), interval '1 month') AS start
                ), stu AS (
                  SELECT id, COALESCE(date_of_joining, created_at::date) AS joined,
                         (COALESCE(is_deleted, false) OR lower(COALESCE(status, 'active')) NOT IN ('active', 'pending')) AS removed,
                         updated_at::date AS changed
                  FROM users WHERE role = 'Student' AND lower(COALESCE(status, 'active')) NOT IN ('pending', 'rejected')
                )
                SELECT mm.period, to_char(mm.start, 'YYYY-MM') AS key,
                  -- Same figures as Fee Management for that month: every bill of the
                  -- period, and the ones of them that are paid.
                  (SELECT COALESCE(SUM(amount), 0) FROM invoices i WHERE i.billing_period = mm.period)::float AS billed,
                  (SELECT COALESCE(SUM(amount), 0) FROM invoices i WHERE i.billing_period = mm.period AND lower(i.status) = 'paid')::float AS fee_collected,
                  -- Students of that month's bills: still owing something / fully paid.
                  (SELECT count(DISTINCT i.student_id) FROM invoices i WHERE i.billing_period = mm.period
                     AND lower(i.status) NOT IN ('paid', 'waived', 'cancelled', 'held'))::int AS unpaid_students,
                  (SELECT count(DISTINCT i.student_id) FROM invoices i WHERE i.billing_period = mm.period AND lower(i.status) = 'paid'
                     AND NOT EXISTS (SELECT 1 FROM invoices j WHERE j.billing_period = mm.period AND j.student_id = i.student_id
                                     AND lower(j.status) NOT IN ('paid', 'waived', 'cancelled', 'held')))::int AS paid_students,
                  -- Collected split the way Fee Management splits it (by the bill's payment).
                  (SELECT COALESCE(json_object_agg(k, v), '{}'::json) FROM (
                     SELECT CASE WHEN pm.m = 'cash' THEN 'cash' WHEN pm.m IN ('razorpay', 'online') THEN 'online'
                                 WHEN pm.m LIKE '%upi%' OR pm.m LIKE '%screenshot%' OR pm.m LIKE '%proof%' THEN 'upi' ELSE 'other' END AS k,
                            SUM(i.amount)::float AS v
                     FROM invoices i
                     LEFT JOIN LATERAL (SELECT lower(COALESCE(payment_method, 'other')) AS m FROM invoice_payments
                                        WHERE invoice_id = i.id AND status = 'approved' ORDER BY id DESC LIMIT 1) pm ON true
                     WHERE i.billing_period = mm.period AND lower(i.status) = 'paid' GROUP BY 1) x) AS collected_by_method,
                  -- What the month's money in was for: this month's fees, older months, extra bills.
                  (SELECT COALESCE(json_agg(json_build_object('label', y.label, 'amount', y.amount) ORDER BY y.ord, y.label), '[]'::json) FROM (
                     SELECT CASE WHEN i.charge_id IS NOT NULL THEN 'Extra bills' ELSE COALESCE(i.billing_period, 'Other') || ' fees' END AS label,
                            CASE WHEN i.charge_id IS NOT NULL THEN 2 WHEN i.billing_period = mm.period THEN 0 ELSE 1 END AS ord,
                            SUM(p.amount)::float AS amount
                     FROM invoice_payments p LEFT JOIN invoices i ON i.id = p.invoice_id
                     WHERE p.status = 'approved' AND p.reversed_at IS NULL
                       AND COALESCE(p.paid_at::date, p.approved_at::date, p.payment_date) >= mm.start AND COALESCE(p.paid_at::date, p.approved_at::date, p.payment_date) < mm.next
                     GROUP BY 1, 2) y) AS received_for,
                  -- All money that came in that month (any month's bill, extra bills).
                  (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p WHERE p.status = 'approved' AND p.reversed_at IS NULL
                     AND COALESCE(p.paid_at::date, p.approved_at::date, p.payment_date) >= mm.start AND COALESCE(p.paid_at::date, p.approved_at::date, p.payment_date) < mm.next)::float AS collected,
                  (SELECT COALESCE(SUM(e.amount), 0) FROM expenses e WHERE COALESCE(e.is_deleted, false) = false AND e.expense_date >= mm.start AND e.expense_date < mm.next)::float AS expenses,
                  (SELECT count(*) FROM stu WHERE joined >= mm.start AND joined < mm.next)::int AS new_students,
                  (SELECT count(*) FROM stu WHERE removed AND changed >= mm.start AND changed < mm.next)::int AS left_students,
                  (SELECT count(*) FROM stu WHERE joined < mm.next AND NOT (removed AND changed < mm.next))::int AS active_students,
                  (SELECT ROUND(100.0 * SUM(CASE WHEN lower(a.status) IN ('present', 'late') THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0))
                     FROM attendance a JOIN class_sessions s ON s.id = a.session_id WHERE s.session_date >= mm.start AND s.session_date < mm.next)::int AS attendance_pct,
                  (SELECT count(*) FILTER (WHERE lower(a.status) IN ('present', 'late'))
                     FROM attendance a JOIN class_sessions s ON s.id = a.session_id WHERE s.session_date >= mm.start AND s.session_date < mm.next)::int AS attendance_present,
                  (SELECT count(*) FROM attendance a JOIN class_sessions s ON s.id = a.session_id WHERE s.session_date >= mm.start AND s.session_date < mm.next)::int AS attendance_total,
                  (SELECT count(*) FROM class_sessions s WHERE s.marked_at IS NOT NULL AND s.session_date >= mm.start AND s.session_date < mm.next)::int AS classes_marked
                FROM mm ORDER BY mm.start`)).rows
                // Profit for a month = that month's fees collected − that month's expenses
                // (fees paid late still count, in the month they were billed for).
                .map(r => ({ ...r, profit: Number(r.fee_collected) - Number(r.expenses) }));

            const teachers = (await pool.query(`
                WITH b AS (
                  SELECT b.id, b.teacher_id, COALESCE(b.student_ids, ARRAY[]::int[]) AS sids FROM batches b
                ), s AS (
                  SELECT s.id, s.session_date, s.marked_at, COALESCE(s.teacher_id, b.teacher_id) AS teacher_id
                  FROM class_sessions s LEFT JOIN batches b ON b.id = s.batch_id
                ), per AS (
                  SELECT s.teacher_id,
                    count(*) FILTER (WHERE s.marked_at IS NOT NULL AND s.session_date >= date_trunc('month', CURRENT_DATE)) AS classes_this,
                    count(*) FILTER (WHERE s.marked_at IS NOT NULL AND s.session_date >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND s.session_date < date_trunc('month', CURRENT_DATE)) AS classes_last
                  FROM s GROUP BY 1
                ), att AS (
                  SELECT s.teacher_id,
                    ROUND(100.0 * count(*) FILTER (WHERE s.session_date >= date_trunc('month', CURRENT_DATE) AND lower(a.status) IN ('present','late'))
                      / NULLIF(count(*) FILTER (WHERE s.session_date >= date_trunc('month', CURRENT_DATE)), 0)) AS att_this,
                    ROUND(100.0 * count(*) FILTER (WHERE s.session_date >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND s.session_date < date_trunc('month', CURRENT_DATE) AND lower(a.status) IN ('present','late'))
                      / NULLIF(count(*) FILTER (WHERE s.session_date >= date_trunc('month', CURRENT_DATE) - interval '1 month' AND s.session_date < date_trunc('month', CURRENT_DATE)), 0)) AS att_last
                  FROM attendance a JOIN s ON s.id = a.session_id GROUP BY 1
                )
                SELECT u.id, u.name,
                  (SELECT count(*) FROM b WHERE b.teacher_id = u.id AND cardinality(b.sids) > 0)::int AS batches,
                  (SELECT count(DISTINCT x) FROM b, unnest(b.sids) x WHERE b.teacher_id = u.id)::int AS students,
                  COALESCE(per.classes_this, 0)::int AS classes_this, COALESCE(per.classes_last, 0)::int AS classes_last,
                  att.att_this::int AS attendance_this, att.att_last::int AS attendance_last,
                  -- Month by month (24 months), so any month or year can be compared.
                  COALESCE((SELECT json_agg(json_build_object('key', k.key, 'classes', k.classes, 'present', k.present, 'total', k.total))
                    FROM (
                      SELECT to_char(s2.session_date, 'YYYY-MM') AS key,
                        count(DISTINCT s2.id) FILTER (WHERE s2.marked_at IS NOT NULL)::int AS classes,
                        count(a2.id) FILTER (WHERE lower(a2.status) IN ('present', 'late'))::int AS present,
                        count(a2.id)::int AS total
                      FROM s s2 LEFT JOIN attendance a2 ON a2.session_id = s2.id
                      WHERE s2.teacher_id = u.id AND s2.session_date >= date_trunc('month', CURRENT_DATE) - interval '23 months'
                      GROUP BY 1
                    ) k), '[]'::json) AS monthly
                FROM users u LEFT JOIN per ON per.teacher_id = u.id LEFT JOIN att ON att.teacher_id = u.id
                WHERE u.role = 'Teacher' AND COALESCE(u.is_deleted, false) = false AND lower(COALESCE(u.status, 'active')) = 'active'
                ORDER BY 4 DESC, u.name`)).rows;

            const courses = (await pool.query(`
                SELECT c.name, count(DISTINCT x)::int AS students
                FROM batches b JOIN courses c ON c.id = b.course_id, unnest(COALESCE(b.student_ids, ARRAY[]::int[])) x
                JOIN users u ON u.id = x AND COALESCE(u.is_deleted, false) = false AND lower(COALESCE(u.status, 'active')) = 'active'
                GROUP BY c.name ORDER BY 2 DESC`)).rows;

            const dues = (await pool.query(`
                SELECT COALESCE(SUM(i.amount - COALESCE(p.paid, 0)), 0)::float AS outstanding,
                       count(DISTINCT i.student_id)::int AS students,
                       COALESCE(SUM(i.amount - COALESCE(p.paid, 0)) FILTER (WHERE i.due_date < CURRENT_DATE), 0)::float AS overdue
                FROM invoices i
                LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM invoice_payments WHERE status = 'approved' AND reversed_at IS NULL GROUP BY 1) p ON p.invoice_id = i.id
                WHERE i.status NOT IN ('paid', 'waived', 'cancelled', 'held')`)).rows[0];

            // The same unpaid bills, for the drill-down: by month and by student.
            const unpaid = (await pool.query(`
                SELECT i.student_id, i.billing_period, i.due_date, (i.amount - COALESCE(p.paid, 0))::float AS owed,
                       COALESCE(u.display_name, u.name) AS name, u.user_id, u.contact_number AS phone, pu.name AS parent_name
                FROM invoices i
                LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM invoice_payments WHERE status = 'approved' AND reversed_at IS NULL GROUP BY 1) p ON p.invoice_id = i.id
                LEFT JOIN users u ON u.id = i.student_id
                LEFT JOIN users pu ON pu.id = u.parent_id
                WHERE i.status NOT IN ('paid', 'waived', 'cancelled', 'held') AND i.amount - COALESCE(p.paid, 0) > 0`)).rows;
            const today = toDateStr(new Date());
            const byMonth = new Map();
            const byStudent = new Map();
            for (const r of unpaid) {
                const due = r.due_date ? billDateStr(r.due_date) : null;
                const late = !!(due && due < today);
                const period = r.billing_period || 'Other';
                const m = byMonth.get(period) || { period, amount: 0, overdue: 0, bills: 0, students: new Set(), sort: due || '' };
                m.amount += r.owed; m.bills++; m.students.add(r.student_id); if (late) m.overdue += r.owed;
                if (due && due > m.sort) m.sort = due;
                byMonth.set(period, m);
                const s = byStudent.get(r.student_id) || { id: r.student_id, name: r.name, user_id: r.user_id, phone: r.phone, parent_name: r.parent_name, amount: 0, overdue: 0, months: [], oldest_due: null };
                s.amount += r.owed; if (late) s.overdue += r.owed;
                if (!s.months.includes(period)) s.months.push(period);
                if (due && (!s.oldest_due || due < s.oldest_due)) s.oldest_due = due;
                byStudent.set(r.student_id, s);
            }
            dues.by_month = [...byMonth.values()].sort((a, b) => String(b.sort).localeCompare(String(a.sort)))
                .map(({ students, sort, ...m }) => ({
                    ...m, students: students.size,
                    // How many have fully paid that month (null for months older than the 24 shown).
                    paid_students: (months.find(x => x.period === m.period) || {}).paid_students ?? null,
                }));
            dues.by_student = [...byStudent.values()].sort((a, b) => b.overdue - a.overdue || b.amount - a.amount);
            // So the card can say "254 of 361 students still owe" (same "active
            // student" rule as the Students list and Fee Management).
            const activeIds = (await pool.query(
                `SELECT id FROM users WHERE LOWER(TRIM(role)) = 'student' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')`)).rows.map(r => r.id);
            dues.active_students = activeIds.length;
            dues.active_owing = activeIds.filter(id => byStudent.has(id)).length;

            res.json({ months, teachers, courses, dues });
        } catch (error) {
            console.error('Error building owner overview:', error);
            res.status(500).json({ message: 'Could not load the owner overview.' });
        }
    });

    app.get('/api/session', (req, res) => {
        if (req.session.user) res.json(req.session.user);
        else res.status(401).json(null);
    });

    // --- Account deletion ---
    // Accounts are deleted only by an admin (Admin → users → delete, then Trash).
    // Students and parents cannot delete themselves: the app's button is gone,
    // and older app versions that still show it get this refusal. Families who
    // want their account removed ask the academy, or use the request form at
    // nadanaloga.com/delete-account, which only emails the admin.
    app.post('/api/account/delete', ensureAuthenticated, (req, res) => {
        res.status(403).json({
            message: 'Accounts are deleted by the academy only. Please contact Nadanaloga to remove your account.',
        });
    });

    // Deletion request from the website (people who no longer have the app).
    app.post('/api/account/delete-request', async (req, res) => {
        const { name, identifier, reason } = req.body || {};
        if (!identifier) {
            return res.status(400).json({ message: 'Please give the email or phone number of the account.' });
        }
        res.json({ success: true, message: 'Request received. We will confirm by email within 7 days.' });
        try {
            sendEmailBackground(ADMIN_NOTIFY_EMAIL, 'Admin', 'Account deletion request - Nadanaloga',
                `A deletion request was submitted on the website.\n\n` +
                `Name: ${name || 'not given'}\nAccount: ${identifier}\nReason: ${reason || 'not given'}\n\n` +
                `Delete the account in Admin → Students/Teachers within 7 days (Google Play policy).`);
            if (String(identifier).includes('@')) {
                sendEmailBackground(identifier, name || 'there', 'We received your deletion request - Nadanaloga',
                    `We have received your request to delete your Nadanaloga account.\n\n` +
                    `Our team will remove the account within 7 days and confirm by email. ` +
                    `Payment records are kept only as long as the law requires.`, 'essential');
            }
        } catch (mailErr) {
            console.error('[Account delete request] email error:', mailErr.message);
        }
    });

    app.post('/api/logout', (req, res) => {
        if (!req.session) {
            res.clearCookie('connect.sid');
            return res.status(200).json({ message: 'Logout successful' });
        }
        req.session.destroy(err => {
            if (err) {
                // Still clear the cookie even if session destroy fails
                res.clearCookie('connect.sid');
                return res.status(200).json({ message: 'Logout successful' });
            }
            res.clearCookie('connect.sid');
            res.status(200).json({ message: 'Logout successful' });
        });
    });

    app.post('/api/contact', async (req, res) => {
        try {
            const { name, email, message } = req.body;
            if (isBotSubmission(req, { name, email, message, requireMessage: true, kind: 'contact' })) return res.status(200).json({ success: true });
            await pool.query(
                'INSERT INTO contacts (name, email, message) VALUES ($1, $2, $3)',
                [name, email, message]
            );
            res.status(200).json({ success: true });
        } catch (error) {
            res.status(500).json({ message: 'Failed to submit message.' });
        }
    });

    app.get('/api/courses', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM courses');
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ message: 'Server error fetching courses.' });
        }
    });

    app.get('/api/locations', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM locations WHERE is_active = true ORDER BY created_at');
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ message: 'Server error fetching locations.' });
        }
    });

    // --- Email API Endpoints ---
    // Registration notification endpoint (doesn't require users table)
    // These per-topic email endpoints were called straight from the browser,
    // by anyone, regardless of Admin -> Notification settings. They now need
    // an admin, never mail a stand-in child address, and send only when email
    // is on for their event. (Registered first, so they run before the routes.)
    const EMAIL_ROUTE_EVENTS = {
        '/api/send-batch-allocation-email': 'batch.allocation',
        '/api/send-grade-exam-email': 'content.grade_exam',
        '/api/send-book-materials-email': 'content.material',
        '/api/send-event-email': 'content.event',
        '/api/send-notice-email': 'content.notice',
        '/api/send-payment-email': 'fees.payment_received',
        '/api/send-profile-update-email': 'profile.updated',
    };
    for (const [route, key] of Object.entries(EMAIL_ROUTE_EVENTS)) {
        app.post(route, ensureAdmin, async (req, res, next) => {
            const to = String((req.body && req.body.studentEmail) || '').trim();
            if (!to.includes('@') || /\.nadanaloga\.local$/i.test(to)) {
                return res.json({ success: true, skipped: 'no real email address' });
            }
            if (!(await channelsFor(key)).email) {
                console.log(`[Email] Off in notification settings (${key}): ${route} to ${to}`);
                return res.json({ success: true, skipped: 'email is off for this event in notification settings' });
            }
            next();
        });
    }

    app.post('/api/send-registration-emails', async (req, res) => {
        try {
            const { userName, userEmail, courses, contactNumber, fatherName, standard, schoolName, address, dateOfJoining, notes } = req.body;

            if (!userEmail || !userName) {
                return res.status(400).json({ message: 'User email and name are required.' });
            }

            console.log('[DEBUG] Sending registration emails for:', userEmail);

            if (!mailTransporter) {
                console.log('[Email] SMTP not configured - emails disabled. Would send to:', userEmail);
                return res.status(200).json({
                    success: false,
                    message: 'SMTP not configured - emails are disabled. Check SMTP_HOST, SMTP_USER, SMTP_PASS environment variables.',
                    testMode: true
                });
            }

            let emailsSent = 0;
            const emailErrors = [];

            // Send welcome email to user
            try {
                const coursesList = courses && courses.length > 0
                    ? courses.join(', ')
                    : 'No specific courses selected';

                const welcomeMessage = `Thank you for registering with Nadanaloga Academy!

Your registration has been successfully submitted with the following details:

👤 Name: ${userName}
📧 Email: ${userEmail}
📚 Courses of Interest: ${coursesList}
📞 Contact: ${contactNumber || 'Not provided'}

What happens next?
✅ Our admin team will review your application
✅ You'll receive a confirmation email once approved
✅ We'll contact you to discuss class schedules and batch allocation

If you have any questions, feel free to contact us at nadanaloga2026@gmail.com.

Welcome to the Nadanaloga family!`;

                const userMailOptions = {
                    from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                    to: userEmail,
                    subject: 'Welcome to Nadanaloga Academy!',
                    html: createEmailTemplate(userName, 'Welcome to Nadanaloga Academy!', welcomeMessage)
                };

                // Follows the "Welcome" email switch in Notification settings, and
                // never mails a stand-in child address.
                if ((await channelsFor('registration.welcome')).email && !/\.nadanaloga\.local$/i.test(String(userEmail || ''))) {
                    await mailTransporter.sendMail(userMailOptions);
                    console.log(`📧 Welcome email sent to: ${userEmail}`);
                }
                emailsSent++;
            } catch (emailError) {
                console.error('Error sending welcome email:', emailError.message);
                emailErrors.push(`Welcome email: ${emailError.message}`);
            }

            // Send notification email to admin
            try {
                const adminMessage = `A new student has registered on Nadanaloga Academy:

👤 Name: ${userName}
📧 Email: ${userEmail}
📞 Contact: ${contactNumber || 'Not provided'}
📚 Courses of Interest: ${courses && courses.length > 0 ? courses.join(', ') : 'No specific courses selected'}
👨‍👩‍👧‍👦 Father's Name: ${fatherName || 'Not provided'}
🎓 Standard/Class: ${standard || 'Not provided'}
🏫 School: ${schoolName || 'Not provided'}
📍 Address: ${address || 'Not provided'}
📅 Date of Joining: ${dateOfJoining || 'Not provided'}
📝 Notes: ${notes || 'None'}

Please review and approve this registration in the admin panel.`;

                const adminMailOptions = {
                    from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                    to: 'nadanaloga2026@gmail.com',
                    subject: 'New Student Registration - Nadanaloga Academy',
                    html: createEmailTemplate('Admin', 'New Student Registration', adminMessage)
                };

                await mailTransporter.sendMail(adminMailOptions);
                console.log('📧 Admin notification email sent');
                emailsSent++;
            } catch (emailError) {
                console.error('Error sending admin notification email:', emailError.message);
                emailErrors.push(`Admin email: ${emailError.message}`);
            }

            res.status(200).json({
                success: emailsSent > 0,
                message: emailsSent > 0
                    ? `${emailsSent} registration email(s) sent successfully`
                    : 'Failed to send registration emails',
                emailsSent,
                errors: emailErrors.length > 0 ? emailErrors : undefined
            });
        } catch (error) {
            console.error('Registration email error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to send registration emails',
                error: error.message
            });
        }
    });

    // Batch Allocation Email Notification
    app.post('/api/send-batch-allocation-email', async (req, res) => {
        try {
            const { studentName, studentEmail, batchName, courseName, teacherName, schedule, location, startDate } = req.body;

            if (!studentEmail || !studentName || !batchName) {
                return res.status(400).json({ message: 'Student email, name, and batch name are required.' });
            }

            console.log('[DEBUG] Sending batch allocation email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const batchMessage = `Congratulations! You have been allocated to a new batch.

📚 Course: ${courseName || 'Not specified'}
👥 Batch Name: ${batchName}
👨‍🏫 Teacher: ${teacherName || 'To be assigned'}
📅 Schedule: ${schedule || 'To be confirmed'}
📍 Location: ${location || 'Online/To be confirmed'}
🚀 Start Date: ${startDate || 'To be announced'}

Please log in to your student portal for more details and to access your learning materials.

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `Batch Allocation Confirmed - ${courseName || 'Course'}`,
                html: createEmailTemplate(studentName, 'Batch Allocation Confirmed', batchMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Batch allocation email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Batch allocation email sent successfully' });
        } catch (error) {
            console.error('Batch allocation email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send batch allocation email', error: error.message });
        }
    });

    // Grade Exam Result Email Notification
    app.post('/api/send-grade-exam-email', async (req, res) => {
        try {
            const { studentName, studentEmail, examName, courseName, grade, score, feedback, date } = req.body;

            if (!studentEmail || !studentName || !examName) {
                return res.status(400).json({ message: 'Student email, name, and exam name are required.' });
            }

            console.log('[DEBUG] Sending grade exam email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const gradeMessage = `Your exam results are now available!

📋 Exam: ${examName}
📚 Course: ${courseName || 'Not specified'}
📅 Date: ${date || 'Not specified'}
⭐ Grade: ${grade || 'Not specified'}
📊 Score: ${score || 'Not specified'}

${feedback ? `📝 Teacher Feedback:\n${feedback}` : ''}

Keep up the great work! Log in to your student portal to view detailed results.

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `Exam Results Available - ${examName}`,
                html: createEmailTemplate(studentName, 'Exam Results Available', gradeMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Grade exam email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Grade exam email sent successfully' });
        } catch (error) {
            console.error('Grade exam email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send grade exam email', error: error.message });
        }
    });

    // Book Materials Email Notification
    app.post('/api/send-book-materials-email', async (req, res) => {
        try {
            const { studentName, studentEmail, materialTitle, courseName, description, downloadLink, sharedBy } = req.body;

            if (!studentEmail || !studentName || !materialTitle) {
                return res.status(400).json({ message: 'Student email, name, and material title are required.' });
            }

            console.log('[DEBUG] Sending book materials email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const materialsMessage = `New study material has been shared with you!

📖 Material: ${materialTitle}
📚 Course: ${courseName || 'General'}
👨‍🏫 Shared by: ${sharedBy || 'Your teacher'}

${description ? `📝 Description:\n${description}` : ''}

${downloadLink ? `🔗 Download Link: ${downloadLink}` : 'Please log in to your student portal to access the material.'}

Happy learning!

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `New Study Material - ${materialTitle}`,
                html: createEmailTemplate(studentName, 'New Study Material Available', materialsMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Book materials email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Book materials email sent successfully' });
        } catch (error) {
            console.error('Book materials email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send book materials email', error: error.message });
        }
    });

    // Events Email Notification
    app.post('/api/send-event-email', async (req, res) => {
        try {
            const { studentName, studentEmail, eventTitle, eventDescription, eventDate, eventTime, location, registrationRequired } = req.body;

            if (!studentEmail || !studentName || !eventTitle) {
                return res.status(400).json({ message: 'Student email, name, and event title are required.' });
            }

            console.log('[DEBUG] Sending event email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const eventMessage = `You're invited to an upcoming event!

🎉 Event: ${eventTitle}
📅 Date: ${eventDate || 'To be announced'}
🕐 Time: ${eventTime || 'To be announced'}
📍 Location: ${location || 'To be announced'}

${eventDescription ? `📝 Description:\n${eventDescription}` : ''}

${registrationRequired ? '⚠️ Registration required. Please log in to your portal to register.' : 'No registration required. Just show up!'}

We look forward to seeing you there!

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `Event Invitation - ${eventTitle}`,
                html: createEmailTemplate(studentName, 'Event Invitation', eventMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Event email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Event email sent successfully' });
        } catch (error) {
            console.error('Event email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send event email', error: error.message });
        }
    });

    // Notice Email Notification
    app.post('/api/send-notice-email', async (req, res) => {
        try {
            const { studentName, studentEmail, noticeTitle, noticeContent, priority, expiryDate, issuedBy } = req.body;

            if (!studentEmail || !studentName || !noticeTitle) {
                return res.status(400).json({ message: 'Student email, name, and notice title are required.' });
            }

            console.log('[DEBUG] Sending notice email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const priorityEmoji = priority === 'high' ? '🚨' : priority === 'medium' ? '⚠️' : 'ℹ️';

            const noticeMessage = `${priorityEmoji} Important Notice

📢 ${noticeTitle}

${noticeContent}

${issuedBy ? `📝 Issued by: ${issuedBy}` : ''}
${expiryDate ? `⏰ Valid until: ${expiryDate}` : ''}

Please take note of this information and log in to your portal for any required actions.

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `Notice - ${noticeTitle}`,
                html: createEmailTemplate(studentName, 'Important Notice', noticeMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Notice email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Notice email sent successfully' });
        } catch (error) {
            console.error('Notice email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send notice email', error: error.message });
        }
    });

    // Payment History Email Notification
    app.post('/api/send-payment-email', async (req, res) => {
        try {
            const { studentName, studentEmail, transactionId, amount, paymentDate, description, status, invoiceLink } = req.body;

            if (!studentEmail || !studentName || !transactionId) {
                return res.status(400).json({ message: 'Student email, name, and transaction ID are required.' });
            }

            console.log('[DEBUG] Sending payment email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const statusEmoji = status === 'completed' ? '✅' : status === 'pending' ? '⏳' : '❌';

            const paymentMessage = `Payment Receipt ${statusEmoji}

💳 Transaction ID: ${transactionId}
💰 Amount: ${amount || 'N/A'}
📅 Date: ${paymentDate || 'N/A'}
📋 Description: ${description || 'Payment'}
📊 Status: ${status || 'Completed'}

${invoiceLink ? `📄 Download Invoice: ${invoiceLink}` : 'Your receipt is attached or available in your student portal.'}

Thank you for your payment!

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: `Payment Receipt - ${transactionId}`,
                html: createEmailTemplate(studentName, 'Payment Receipt', paymentMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Payment email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Payment email sent successfully' });
        } catch (error) {
            console.error('Payment email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send payment email', error: error.message });
        }
    });

    // Profile Update Email Notification
    app.post('/api/send-profile-update-email', async (req, res) => {
        try {
            const { studentName, studentEmail, updatedFields, updatedBy } = req.body;

            if (!studentEmail || !studentName) {
                return res.status(400).json({ message: 'Student email and name are required.' });
            }

            console.log('[DEBUG] Sending profile update email to:', studentEmail);

            if (!mailTransporter) {
                return res.status(200).json({ success: true, message: 'Email sent (test mode)' });
            }

            const fieldsText = updatedFields && updatedFields.length > 0
                ? updatedFields.join(', ')
                : 'various fields';

            const profileMessage = `Your profile has been updated successfully!

🔄 Updated Information: ${fieldsText}
👤 Updated by: ${updatedBy || 'System'}
📅 Date: ${new Date().toLocaleDateString()}

Please log in to your student portal to review the changes.

If you didn't request these changes, please contact us immediately.

Best regards,
Nadanaloga Academy Team`;

            const mailOptions = {
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: studentEmail,
                subject: 'Profile Updated - Nadanaloga Academy',
                html: createEmailTemplate(studentName, 'Profile Updated', profileMessage)
            };

            await mailTransporter.sendMail(mailOptions);
            console.log(`📧 Profile update email sent to: ${studentEmail}`);

            res.status(200).json({ success: true, message: 'Profile update email sent successfully' });
        } catch (error) {
            console.error('Profile update email error:', error);
            res.status(500).json({ success: false, message: 'Failed to send profile update email', error: error.message });
        }
    });

    // --- SMTP Diagnostic Endpoint (Admin only) ---
    app.get('/api/test-smtp', ensureAdmin, async (req, res) => {
        try {
            const config = {
                ...smtpConfigInfo,
                transporterExists: !!mailTransporter,
                isEtherealMode,
                envVars: {
                    SMTP_HOST: process.env.SMTP_HOST ? 'SET' : 'MISSING',
                    SMTP_PORT: process.env.SMTP_PORT || '(default 587)',
                    SMTP_USER: process.env.SMTP_USER ? process.env.SMTP_USER.substring(0, 4) + '***' : 'MISSING',
                    SMTP_PASS: process.env.SMTP_PASS ? `SET (length: ${process.env.SMTP_PASS.length})` : 'MISSING',
                    SMTP_FROM_EMAIL: process.env.SMTP_FROM_EMAIL || '(not set, using SMTP_USER)',
                }
            };

            // Try to verify connection now
            if (mailTransporter && !isEtherealMode) {
                try {
                    await mailTransporter.verify();
                    config.liveVerification = 'SUCCESS';
                } catch (verifyErr) {
                    config.liveVerification = 'FAILED: ' + verifyErr.message;
                }
            }

            res.json(config);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // --- Send Test Email (Admin only) ---
    app.post('/api/test-smtp', ensureAdmin, async (req, res) => {
        try {
            if (!mailTransporter || isEtherealMode) {
                return res.status(400).json({ success: false, message: 'SMTP not configured. Check env vars.' });
            }

            const testTo = req.body.to || req.session.user.email;
            const emailHtml = createEmailTemplate('Admin', 'SMTP Test', 'This is a test email from Nadanaloga. If you received this, SMTP is working correctly.');

            await mailTransporter.sendMail({
                from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                to: testTo,
                subject: 'Nadanaloga - SMTP Test Email',
                html: emailHtml,
            });

            res.json({ success: true, message: `Test email sent to ${testTo}` });
        } catch (error) {
            res.status(500).json({ success: false, message: 'Send failed', error: error.message });
        }
    });

    // General email endpoint. It used to send anything to anyone without a
    // login (an open relay). Now: a signed-out visitor or a family can only
    // reach the academy's own inbox (enquiry forms); an admin can mail a person,
    // through the same settings gate as every other email (event_key or the
    // subject decides which setting applies).
    // Public forms (contact, enrol, demo booking) and bots. A bot is caught by:
    // the hidden "website" field (people never see it, bots fill it), a form
    // sent within 3 seconds of opening (or without the page's timer), more than
    // 5 sends from one address in 10 minutes, or obviously fake details (a
    // phone that is not a real number, an email full of dots, a name with
    // digits, a message with no words). Caught ones get a normal "thank you"
    // and are dropped quietly, so the bot does not learn to adapt.
    const formHits = new Map();
    const isBotSubmission = (req, fields = {}) => {
        const b = req.body || {};
        const reasons = [];
        if (String(b.website || '').trim()) reasons.push('trap field');
        const started = Number(b.form_started_at);
        if (!started) reasons.push('no timer');
        else if (Date.now() - started < 3000) reasons.push('too fast');
        const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
        const now = Date.now();
        const hits = (formHits.get(ip) || []).filter(x => now - x < 10 * 60 * 1000);
        hits.push(now); formHits.set(ip, hits);
        if (formHits.size > 5000) formHits.clear();
        if (hits.length > 5) reasons.push('too many');
        const phone = String(fields.phone || '').trim();
        if (phone) {
            const d = phone.replace(/\D/g, '');
            const abroad = (phone.startsWith('+') && !phone.startsWith('+91')) || (fields.country && !/^india$/i.test(String(fields.country).trim()));
            const local = d.replace(/^(91|0)(?=\d{10}$)/, '');
            if (abroad ? (d.length < 7 || d.length > 15) : !/^[6-9]\d{9}$/.test(local)) reasons.push('phone');
        }
        const email = String(fields.email || '').trim();
        if (email) { const [lp, dom] = email.split('@'); if (!dom || (lp.match(/\./g) || []).length >= 3) reasons.push('email'); }
        if (fields.name && /\d/.test(String(fields.name))) reasons.push('name');
        if (fields.requireMessage && !/[a-z஀-௿]/i.test(String(fields.message || ''))) reasons.push('message');
        if (reasons.length) console.log(`[Spam] dropped ${fields.kind || 'form'} from ${ip}: ${reasons.join(', ')}`);
        return reasons.length > 0;
    };

    app.post('/api/send-email', async (req, res) => {
        const { to, subject, body, recipientName, event_key } = req.body || {};
        if (!subject || !body) {
            return res.status(400).json({ message: 'Missing required fields: subject, body' });
        }
        const me = req.session && req.session.user;
        const isAdmin = !!me && String(me.role || '').toLowerCase() === 'admin';
        if (!isAdmin) {
            // From a public form: only ever to the academy, and bots are dropped.
            if (isBotSubmission(req, { ...(req.body.fields || {}), kind: (req.body.fields && req.body.fields.kind) || 'website form' })) return res.json({ success: true });
            sendEmailBackground(ADMIN_NOTIFY_EMAIL, 'Admin', subject, `${body}\n\n(From the website${to ? `, for ${to}` : ''}.)`);
            return res.json({ success: true });
        }
        if (!to) return res.status(400).json({ message: 'Missing required field: to' });
        sendEmailBackground(to, recipientName || 'there', subject, body, event_key || null);
        res.json({ success: true });
    });

    app.post('/api/register-with-email', async (req, res) => {
        try {
            console.log('[DEBUG] Registration request received:', req.body);
            const { password, ...userData } = req.body;

            if (!userData.email) {
                console.log('[ERROR] Email is missing');
                return res.status(400).json({ message: 'Email is required.' });
            }

            const normalizedEmail = userData.email.toLowerCase();
            console.log('[DEBUG] Processing registration for:', normalizedEmail);

            const existingUserResult = await pool.query('SELECT id, is_deleted FROM users WHERE email = $1', [normalizedEmail]);
            if (existingUserResult.rows.length > 0) {
                const existingUser = existingUserResult.rows[0];
                if (existingUser.is_deleted) {
                    // Re-activate soft-deleted user
                    if (!password) return res.status(400).json({ message: 'Password is required.' });
                    const hashedPassword = await bcrypt.hash(password, 10);
                    if (normalizedEmail === 'admin@nadanaloga.com') userData.role = 'Admin';
                    const result = await pool.query(
                        `UPDATE users SET name=$1, password=$2, role=$3, class_preference=$4, photo_url=$5, dob=$6, sex=$7, contact_number=$8, address=$9, date_of_joining=$10, courses=$11, father_name=$12, standard=$13, school_name=$14, grade=$15, notes=$16, course_expertise=$17, educational_qualifications=$18, employment_type=$19, is_deleted=false WHERE id=$20 RETURNING id`,
                        [
                            userData.name, hashedPassword, userData.role || 'Student',
                            userData.class_preference || userData.classPreference,
                            userData.photo_url || userData.photoUrl,
                            userData.dob, userData.sex,
                            userData.contact_number || userData.contactNumber,
                            userData.address,
                            userData.date_of_joining || userData.dateOfJoining,
                            JSON.stringify(userData.courses || []),
                            userData.father_name || userData.fatherName,
                            userData.standard,
                            userData.school_name || userData.schoolName,
                            userData.grade, userData.notes,
                            JSON.stringify(userData.course_expertise || userData.courseExpertise || []),
                            userData.educational_qualifications || userData.educationalQualifications,
                            userData.employment_type || userData.employmentType,
                            existingUser.id
                        ]
                    );
                    // Continue with the same newUserId flow for email sending etc.
                    const newUserId = result.rows[0].id;
                    console.log('[DEBUG] Re-activated soft-deleted user with ID:', newUserId);
                    // Skip to sending emails - return early after email logic
                    res.status(201).json({ id: newUserId, message: 'Registration successful (re-activated).' });
                    return;
                }
                // Email already in use → attach as a linked family profile (shared login).
                try {
                    const linked = await createLinkedFamilyProfile(existingUser.id, { ...userData });
                    return res.status(201).json({ id: linked.id, message: 'Registration successful (added to family).' });
                } catch (attachErr) {
                    console.error('[RegisterWithEmail] Failed to attach to family:', attachErr.message);
                    return res.status(409).json({ message: 'This email is already registered. Please try logging in.' });
                }
            }

            if (normalizedEmail === 'admin@nadanaloga.com') userData.role = 'Admin';
            if (!password) {
                console.log('[ERROR] Password is missing');
                return res.status(400).json({ message: 'Password is required.' });
            }

            console.log('[DEBUG] Hashing password...');
            const hashedPassword = await bcrypt.hash(password, 10);

            console.log('[DEBUG] Preparing database insert with data:', {
                name: userData.name,
                email: normalizedEmail,
                role: userData.role || 'Student',
                class_preference: userData.class_preference || userData.classPreference,
                courses: userData.courses
            });

            // Insert user into database
            const result = await pool.query(
                'INSERT INTO users (name, email, password, role, class_preference, photo_url, dob, sex, contact_number, address, date_of_joining, courses, father_name, standard, school_name, grade, notes, course_expertise, educational_qualifications, employment_type) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) RETURNING id',
                [
                    userData.name, normalizedEmail, hashedPassword, userData.role || 'Student',
                    userData.class_preference || userData.classPreference, userData.photo_url || userData.photoUrl, userData.dob, userData.sex,
                    userData.contact_number || userData.contactNumber, userData.address, userData.date_of_joining || userData.dateOfJoining,
                    JSON.stringify(userData.courses || []), userData.father_name || userData.fatherName, userData.standard,
                    userData.school_name || userData.schoolName, userData.grade, userData.notes,
                    JSON.stringify(userData.course_expertise || userData.courseExpertise || []), userData.educational_qualifications || userData.educationalQualifications,
                    userData.employment_type || userData.employmentType
                ]
            );

            const newUserId = result.rows[0].id;
            console.log('[DEBUG] User registered with ID:', newUserId);

            // Send welcome email to user
            if (mailTransporter) {
                try {
                    const coursesList = userData.courses && userData.courses.length > 0
                        ? userData.courses.join(', ')
                        : 'No specific courses selected';

                    const welcomeMessage = `Thank you for registering with Nadanaloga Academy!

Your registration has been successfully submitted with the following details:

👤 Name: ${userData.name}
📧 Email: ${normalizedEmail}
📚 Courses of Interest: ${coursesList}
📞 Contact: ${userData.contact_number || userData.contactNumber || 'Not provided'}

What happens next?
✅ Our admin team will review your application
✅ You'll receive a confirmation email once approved
✅ We'll contact you to discuss class schedules and batch allocation

If you have any questions, feel free to contact us at nadanaloga2026@gmail.com.

Welcome to the Nadanaloga family!`;

                    const userMailOptions = {
                        from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                        to: normalizedEmail,
                        subject: 'Welcome to Nadanaloga Academy!',
                        html: createEmailTemplate(userData.name, 'Welcome to Nadanaloga Academy!', welcomeMessage)
                    };

                    // Follows the "Welcome" email switch in Notification settings, and
                    // never mails a stand-in child address.
                    if ((await channelsFor('registration.welcome')).email && !/\.nadanaloga\.local$/i.test(String(normalizedEmail || ''))) {
                        await mailTransporter.sendMail(userMailOptions);
                        console.log(`📧 Welcome email sent to: ${normalizedEmail}`);
                    }
                } catch (emailError) {
                    console.error('Error sending welcome email:', emailError);
                }
            }

            // Send notification email to admin
            if (mailTransporter) {
                try {
                    const adminMessage = `A new student has registered on Nadanaloga Academy:

👤 Name: ${userData.name}
📧 Email: ${normalizedEmail}
📞 Contact: ${userData.contact_number || userData.contactNumber || 'Not provided'}
📚 Courses of Interest: ${userData.courses && userData.courses.length > 0 ? userData.courses.join(', ') : 'No specific courses selected'}
👨‍👩‍👧‍👦 Father's Name: ${userData.father_name || userData.fatherName || 'Not provided'}
🎓 Standard/Class: ${userData.standard || 'Not provided'}
🏫 School: ${userData.school_name || userData.schoolName || 'Not provided'}
📍 Address: ${userData.address || 'Not provided'}
📅 Date of Joining: ${userData.date_of_joining || userData.dateOfJoining || 'Not provided'}
📝 Notes: ${userData.notes || 'None'}

Please review and approve this registration in the admin panel.`;

                    const adminMailOptions = {
                        from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER,
                        to: 'nadanaloga2026@gmail.com',
                        subject: 'New Student Registration - Nadanaloga Academy',
                        html: createEmailTemplate('Admin', 'New Student Registration', adminMessage)
                    };

                    await mailTransporter.sendMail(adminMailOptions);
                    console.log('📧 Admin notification email sent');
                } catch (emailError) {
                    console.error('Error sending admin notification email:', emailError);
                }
            }

            res.status(201).json({
                message: 'Registration successful',
                userId: newUserId,
                emailSent: !!mailTransporter
            });
        } catch (error) {
            console.error('Registration error:', error);
            res.status(500).json({ message: isAdminUser(req)
                ? `Could not save: ${error.detail || error.message || 'server error'}`
                : 'Server error during registration.' });
        }
    });

    // --- User Management API Endpoints ---
    // Helper function to parse JSON fields in user data
    const parseUserData = (user) => {
        // Never expose the password hash in any API response.
        const { password, ...rest } = user;
        return {
            ...rest,
            courses: safeJsonArray(user.courses),
            course_expertise: safeJsonArray(user.course_expertise)
        };
    };

    // A child profile has a stand-in login address (…@child.nadanaloga.local)
    // because each email can belong to one login only; the family's real address
    // sits on the parent. Screens show contact_email: the user's own address when
    // it is real, else the parent's, else a real address on the same phone
    // number. Null when the family has none. `email` itself is left alone so an
    // edit-and-save never tries to give the child the parent's address.
    const isPlaceholderEmail = (e) => !e || !String(e).includes('@') || String(e).toLowerCase().endsWith('.nadanaloga.local');
    const attachContactEmails = async (users) => {
        const needs = users.filter(u => isPlaceholderEmail(u.email));
        for (const u of users) u.contact_email = isPlaceholderEmail(u.email) ? null : u.email;
        if (!needs.length) return users;
        const parentIds = [...new Set(needs.map(u => u.parent_id).filter(Boolean))];
        const phones = [...new Set(needs.map(u => u.contact_number).filter(Boolean))];
        const rows = (await pool.query(
            `SELECT id, email, contact_number, is_primary FROM users
              WHERE is_deleted = false AND email LIKE '%@%' AND email NOT ILIKE '%.nadanaloga.local'
                AND (id = ANY($1::int[]) OR contact_number = ANY($2::text[]))
              ORDER BY is_primary DESC NULLS LAST, id`,
            [parentIds, phones])).rows;
        const byId = new Map(rows.map(r => [r.id, r.email]));
        const byPhone = new Map();
        for (const r of rows) if (r.contact_number && !byPhone.has(r.contact_number)) byPhone.set(r.contact_number, r.email);
        for (const u of needs) {
            u.contact_email = (u.parent_id && byId.get(u.parent_id)) || (u.contact_number && byPhone.get(u.contact_number)) || null;
        }
        return users;
    };

    // Get all non-deleted users
    app.get('/api/users', ensureAdmin, async (req, res) => {
        try {
            const { role, course_expertise, search } = req.query;
            let query = 'SELECT * FROM users WHERE is_deleted = false';
            const params = [];

            if (role) {
                params.push(role);
                query += ` AND role = $${params.length}`;
            }
            if (course_expertise) {
                params.push(`%${course_expertise}%`);
                query += ` AND course_expertise::text ILIKE $${params.length}`;
            }
            if (search) {
                params.push(`%${search}%`);
                query += ` AND (name ILIKE $${params.length} OR email ILIKE $${params.length} OR user_id ILIKE $${params.length})`;
            }

            query += ' ORDER BY created_at DESC';
            const result = await pool.query(query, params);
            const users = result.rows.map(parseUserData);

            // Enrich students with their per-course grade summary + batch names (for list tiles).
            const studentIds = users
                .filter(u => String(u.role).toLowerCase() === 'student')
                .map(u => u.id);
            if (studentIds.length > 0) {
                const gradeRows = await pool.query(
                    `SELECT scg.student_id, scg.course_id, c.name AS course_name, g.name AS grade_name,
                            ${STUDENT_FEE_SQL} AS monthly_fee, ${STUDENT_CURRENCY_SQL} AS currency,
                            (SELECT sd.discount_percentage FROM student_discounts sd
                             WHERE sd.student_id = scg.student_id AND sd.course_id = scg.course_id AND sd.is_active = TRUE
                             ORDER BY CASE WHEN sd.discount_type = 'batch' THEN 1 ELSE 2 END, sd.discount_percentage DESC
                             LIMIT 1) AS discount_percentage
                     FROM student_course_grades scg LEFT JOIN users su ON su.id = scg.student_id
                     LEFT JOIN courses c ON scg.course_id = c.id
                     LEFT JOIN grades g ON scg.grade_id = g.id
                     WHERE scg.student_id = ANY($1)`, [studentIds]);
                const gradeMap = new Map();
                for (const r of gradeRows.rows) {
                    if (!gradeMap.has(r.student_id)) gradeMap.set(r.student_id, []);
                    const fee = Number(r.monthly_fee || 0);
                    const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
                    const net = pct > 0 ? fee - (fee * pct) / 100 : fee;
                    gradeMap.get(r.student_id).push({
                        course_name: r.course_name,
                        grade_name: r.grade_name,
                        monthly_fee: r.monthly_fee,
                        currency: r.currency,
                        discount_percentage: pct,
                        net_amount: net,
                    });
                }
                const batchRows = await pool.query('SELECT batch_name, student_ids FROM batches');
                const batchMap = new Map();
                for (const b of batchRows.rows) {
                    const ids = Array.isArray(b.student_ids) ? b.student_ids : [];
                    for (const sid of ids) {
                        if (!batchMap.has(sid)) batchMap.set(sid, []);
                        batchMap.get(sid).push(b.batch_name);
                    }
                }
                // Most recent paid invoice per student (for "last paid").
                const paidRows = await pool.query(
                    `SELECT student_id, MAX(COALESCE(updated_at, created_at)) AS last_paid
                     FROM invoices WHERE LOWER(status) = 'paid' AND student_id = ANY($1)
                     GROUP BY student_id`, [studentIds]);
                const paidMap = new Map(paidRows.rows.map(r => [r.student_id, r.last_paid]));
                const parentIds = [...new Set(users.filter(u => u.parent_id).map(u => Number(u.parent_id)))];
                const parentRows = parentIds.length ? (await pool.query(
                    'SELECT id, must_change_password, contact_number FROM users WHERE id = ANY($1::int[])', [parentIds])).rows : [];
                const parentPwd = new Map(parentRows.map(r => [Number(r.id), r.must_change_password === true]));
                const parentPhone = new Map(parentRows.map(r => [Number(r.id), r.contact_number]));
                const phoneKey = (ph) => { const d = String(ph || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : null; };
                const usedRows = (await pool.query(
                    `SELECT id, contact_number, last_login_at, last_login_client, login_count FROM users
                      WHERE is_deleted = false AND last_login_at IS NOT NULL`)).rows;
                const usedById = new Map(usedRows.map(r => [Number(r.id), r]));
                const usedByPhone = new Map();
                for (const r of usedRows) {
                    const k = phoneKey(r.contact_number);
                    if (!k) continue;
                    const cur = usedByPhone.get(k);
                    if (!cur) usedByPhone.set(k, { ...r, login_count: Number(r.login_count || 0) });
                    else {
                        cur.login_count += Number(r.login_count || 0);
                        if (new Date(r.last_login_at) > new Date(cur.last_login_at)) { cur.last_login_at = r.last_login_at; cur.last_login_client = r.last_login_client; }
                    }
                }
                const familyUse = (u) => {
                    const c = [usedById.get(Number(u.id)), u.parent_id && usedById.get(Number(u.parent_id)),
                               usedByPhone.get(phoneKey(u.contact_number)), u.parent_id && usedByPhone.get(phoneKey(parentPhone.get(Number(u.parent_id))))].filter(Boolean);
                    return c.sort((a, b) => new Date(b.last_login_at) - new Date(a.last_login_at))[0] || {};
                };
                for (const u of users) {
                    if (String(u.role).toLowerCase() === 'student') {
                        u.course_grades = gradeMap.get(u.id) || [];
                        u.batch_names = batchMap.get(u.id) || [];
                        u.last_paid = paidMap.get(u.id) || null;
                        u.default_password = u.parent_id ? (parentPwd.get(Number(u.parent_id)) ?? false) : u.must_change_password === true;
                        const login = familyUse(u);
                        u.app_last_login_at = login.last_login_at || null;
                        u.app_last_login_client = login.last_login_client || null;
                        u.app_login_count = Number(login.login_count || 0);
                    }
                }
            }
            // Teachers and others sign in on their own row.
            for (const u of users) {
                if (String(u.role).toLowerCase() !== 'student') {
                    u.default_password = u.must_change_password === true;
                    u.app_last_login_at = u.last_login_at || null;
                    u.app_last_login_client = u.last_login_client || null;
                    u.app_login_count = Number(u.login_count || 0);
                }
            }

            res.json(await attachContactEmails(users));
        } catch (error) {
            console.error('Error fetching users:', error);
            res.status(500).json({ message: 'Server error fetching users.' });
        }
    });

    // Authenticated "family" list for the student/parent dashboards: every STUDENT
    // in the household (all accounts sharing the phone number + their children).
    // A teacher role is deliberately excluded here — these pages treat every row
    // as a student; teaching lives on its own card/dashboard. A lone student
    // always sees at least themselves.
    app.get('/api/family', ensureAuthenticated, async (req, res) => {
        try {
            const { studentIds } = await householdFor(req);
            const ids = studentIds.length ? studentIds : [req.session.user.id];
            const rows = (await pool.query(
                'SELECT * FROM users WHERE id = ANY($1) AND is_deleted = false ORDER BY parent_id NULLS FIRST, COALESCE(display_name, name)',
                [ids]
            )).rows;
            res.json(await attachContactEmails(rows.map(parseUserData)));
        } catch (error) {
            console.error('Error fetching family:', error);
            res.status(500).json({ message: 'Server error fetching family.' });
        }
    });

    // Get user by ID
    app.get('/api/users/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json((await attachContactEmails([parseUserData(result.rows[0])]))[0]);
        } catch (error) {
            console.error('Error fetching user:', error);
            res.status(500).json({ message: 'Server error fetching user.' });
        }
    });

    // Add a child profile linked to a primary account. The child has no usable login
    // of its own (a synthetic internal email + random password satisfy the NOT NULL /
    // UNIQUE constraints, but no one signs in as the child). The family logs in with
    // the primary account's real email and switches between profiles. This is how one
    // email — a teacher who is also a parent, or a parent with several children — can
    // hold multiple people without colliding on the unique email.
    app.post('/api/users/:id/children', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const userData = req.body || {};

            const parentResult = await pool.query('SELECT id, email FROM users WHERE id = $1 AND is_deleted = false', [id]);
            if (parentResult.rows.length === 0) {
                return res.status(404).json({ message: 'Primary account not found.' });
            }
            if (!userData.name) {
                return res.status(400).json({ message: 'Child name is required.' });
            }

            // Generate user_id (NDA-YYYY-XXXX)
            const generatedUserId = await nextFreeUserId();

            // Unique, non-functional placeholder. See the note on the other
            // child-creation path: a +tag on the parent's address reads as a
            // real mailbox to isRealEmail and is confusing to families.
            const syntheticEmail = `${generatedUserId.toLowerCase()}@child.nadanaloga.local`;
            const placeholderPassword = await bcrypt.hash(uuidv4(), 10);

            const result = await pool.query(
                `INSERT INTO users (name, email, password, role, class_preference, photo_url, dob, sex, contact_number, address, date_of_joining, courses, father_name, standard, school_name, grade, notes, user_id, preferred_location_id, parent_id, display_name, is_primary)
                 VALUES ($1, $2, $3, 'Student', $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, false) RETURNING *`,
                [
                    userData.name,
                    syntheticEmail,
                    placeholderPassword,
                    userData.class_preference || userData.classPreference,
                    userData.photo_url || userData.photoUrl,
                    userData.dob, userData.sex,
                    userData.contact_number || userData.contactNumber,
                    userData.address,
                    userData.date_of_joining || userData.dateOfJoining,
                    JSON.stringify(userData.courses || []),
                    userData.father_name || userData.fatherName,
                    userData.standard,
                    userData.school_name || userData.schoolName,
                    userData.grade, userData.notes,
                    generatedUserId,
                    userData.preferred_location_id || userData.preferredLocationId || null,
                    id,
                    userData.display_name || userData.displayName || userData.name,
                ]
            );

            res.status(201).json(parseUserData(result.rows[0]));
        } catch (error) {
            console.error('Error adding child profile:', error);
            res.status(500).json({ message: 'Server error adding child profile.' });
        }
    });

    // List child profiles linked to a primary account.
    app.get('/api/users/:id/children', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'SELECT * FROM users WHERE parent_id = $1 AND is_deleted = false ORDER BY display_name',
                [id]
            );
            res.json(await attachContactEmails(result.rows.map(parseUserData)));
        } catch (error) {
            console.error('Error listing child profiles:', error);
            res.status(500).json({ message: 'Server error listing child profiles.' });
        }
    });

    // Get user by email
    app.post('/api/users/by-email', ensureAdmin, async (req, res) => {
        try {
            const { email } = req.body;
            const result = await pool.query('SELECT * FROM users WHERE email = $1 AND is_deleted = false', [email]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json(parseUserData(result.rows[0]));
        } catch (error) {
            console.error('Error fetching user by email:', error);
            res.status(500).json({ message: 'Server error fetching user.' });
        }
    });

    // Update user
    // Before a phone number is changed: who already has the new number? One
    // phone is one family, so saving it puts this person into that family
    // (one login, one home screen, fees together). The forms ask first.
    app.get('/api/users/:id/phone-family', ensureAdmin, async (req, res) => {
        try {
            const last10 = (v) => String(v || '').replace(/\D/g, '').slice(-10);
            const key = last10(req.query.phone);
            if (key.length < 7) return res.json({ members: [] });
            const me = (await pool.query('SELECT contact_number FROM users WHERE id = $1', [req.params.id])).rows[0];
            if (!me) return res.status(404).json({ message: 'User not found' });
            // Same number as now (however it is written): nothing changes.
            if (last10(me.contact_number) === key) return res.json({ members: [] });
            const members = (await pool.query(
                `SELECT id, COALESCE(display_name, name) AS name, role, user_id FROM users
                  WHERE is_deleted = false AND id <> $1
                    AND RIGHT(regexp_replace(COALESCE(contact_number, ''), '\\D', '', 'g'), 10) = $2
                  ORDER BY (LOWER(role) = 'student'), name`, [req.params.id, key])).rows;
            res.json({ members });
        } catch (error) {
            console.error('Error checking phone family:', error);
            res.status(500).json({ message: 'Server error checking the phone number.' });
        }
    });

    app.put('/api/users/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const userData = req.body;
            // Roles and admin accounts are the super admin's to change.
            if (req.session.user.is_super_admin !== true) {
                delete userData.is_super_admin;
                const target = (await pool.query('SELECT role, is_super_admin FROM users WHERE id = $1', [id])).rows[0];
                if (target && (target.is_super_admin || (String(target.role || '').toLowerCase() === 'admin' && Number(id) !== Number(req.session.user.id)))) {
                    return res.status(403).json({ message: 'Only the super admin can change admin accounts.' });
                }
                if (userData.role && String(userData.role).toLowerCase() === 'admin') {
                    return res.status(403).json({ message: 'Only the super admin can make someone an admin.' });
                }
                if (target && String(target.role || '').toLowerCase() === 'admin') delete userData.role;
            } else if (Number(id) === Number(req.session.user.id)) {
                delete userData.is_super_admin;   // never demote yourself by accident
            }

            // "Yes, add to this family": the admin moved a student onto a number
            // another family already uses. The child also leaves the old
            // family's parent, or both families would see (and be notified
            // about) the same child. The new parent is that number's adult
            // login, else the parent of a child already on that number.
            if (userData.join_family === true && userData.contact_number) {
                const key = String(userData.contact_number).replace(/\D/g, '').slice(-10);
                const me = (await pool.query('SELECT role, parent_id FROM users WHERE id = $1', [id])).rows[0];
                if (me && String(me.role || '').toLowerCase() === 'student' && key.length >= 7) {
                    const others = (await pool.query(
                        `SELECT id, role, parent_id, is_primary FROM users
                          WHERE is_deleted = false AND id <> $1
                            AND RIGHT(regexp_replace(COALESCE(contact_number, ''), '\\D', '', 'g'), 10) = $2
                          ORDER BY (LOWER(role) = 'parent') DESC, is_primary DESC NULLS LAST, id`, [id, key])).rows;
                    const adult = others.find(o => String(o.role || '').toLowerCase() !== 'student' && String(o.role || '').toLowerCase() !== 'admin');
                    const sibling = others.find(o => String(o.role || '').toLowerCase() === 'student' && o.parent_id);
                    if (others.length) {
                        userData.parent_id = adult ? adult.id : sibling ? sibling.parent_id : null;
                        console.log(`[Users] ${id}: joined the family on …${key.slice(-4)} (parent ${userData.parent_id ?? 'none'}, was ${me.parent_id ?? 'none'})`);
                    }
                }
            }
            delete userData.join_family;

            // Overseas family: a 3-letter currency, or nothing for India.
            if (userData.billing_currency !== undefined) userData.billing_currency = normalizeCurrency(userData.billing_currency);

            // "Family email" on a child: a child's own login address is a
            // stand-in, so the address goes on the family's login (the parent,
            // else the main login on the same phone; a child with neither is
            // the login itself). Blank leaves it as it is.
            if (userData.family_email !== undefined) {
                const familyEmail = String(userData.family_email || '').trim().toLowerCase();
                delete userData.family_email;
                if (familyEmail) {
                    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(familyEmail)) return res.status(400).json({ message: 'That family email does not look right.' });
                    const child = (await pool.query('SELECT id, email, parent_id, contact_number FROM users WHERE id = $1', [id])).rows[0];
                    if (!child) return res.status(404).json({ message: 'User not found' });
                    let loginId = child.id;
                    if (isPlaceholderEmail(child.email)) {
                        const parent = child.parent_id
                            ? (await pool.query('SELECT id FROM users WHERE id = $1 AND is_deleted = false', [child.parent_id])).rows[0] : null;
                        const samePhone = !parent && child.contact_number ? (await pool.query(
                            `SELECT id FROM users WHERE is_deleted = false AND contact_number = $1 AND id <> $2
                              ORDER BY is_primary DESC NULLS LAST, (email NOT ILIKE '%.nadanaloga.local') DESC, id LIMIT 1`,
                            [child.contact_number, child.id])).rows[0] : null;
                        loginId = (parent || samePhone || child).id;
                    }
                    const taken = (await pool.query('SELECT id, name FROM users WHERE lower(email) = $1 AND id <> $2 AND is_deleted = false', [familyEmail, loginId])).rows[0];
                    if (taken) return res.status(409).json({ message: `${familyEmail} is already used by ${taken.name}'s login.` });
                    await pool.query('UPDATE users SET email = $1, updated_at = NOW() WHERE id = $2', [familyEmail, loginId]);
                }
            }

            // Only write columns that actually exist. The admin client sends a
            // dozen fields with no column behind them (preferred_timings,
            // documents, schedules, country, timezone, ...) and a single unknown
            // key made Postgres reject the statement, so every "Save Changes"
            // on a student or teacher failed with a 500.
            const columnTypes = new Map((await pool.query(
                `SELECT column_name, data_type FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'users'`
            )).rows.map(r => [r.column_name, r.data_type]));
            const columns = new Set(columnTypes.keys());
            // Shape each value for its column: an empty form field is NULL for
            // dates and numbers (a blank date of birth made every save of that
            // student fail), and lists are stored as JSON text like the import
            // wrote them (pg turned arrays into {"Drawing"}, which read back as
            // a course literally named {"Drawing"}).
            const shape = (key, v) => {
                const type = columnTypes.get(key) || '';
                if (key === 'status' && typeof v === 'string') return v.trim().toLowerCase();
                if (v === '' && !/char|text/.test(type)) return null;
                if ((Array.isArray(v) || (v && typeof v === 'object')) && /char|text|json/.test(type)) return JSON.stringify(v);
                return v;
            };

            const updateFields = [];
            const values = [];
            let paramCount = 1;

            Object.keys(userData).forEach(key => {
                // updated_at is set by the statement itself; letting the client
                // supply it too produced "multiple assignments to same column".
                if (key !== 'id' && key !== 'created_at' && key !== 'updated_at' && columns.has(key)) {
                    updateFields.push(`${key} = $${paramCount}`);
                    values.push(shape(key, userData[key]));
                    paramCount++;
                }
            });

            if (updateFields.length === 0) {
                const unchanged = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
                if (unchanged.rows.length === 0) return res.status(404).json({ message: 'User not found' });
                return res.json(parseUserData(unchanged.rows[0]));
            }

            values.push(id);
            const query = `UPDATE users SET ${updateFields.join(', ')}, updated_at = NOW() WHERE id = $${paramCount} RETURNING *`;

            const before = (await pool.query('SELECT role, courses, date_of_joining FROM users WHERE id = $1', [id])).rows[0];
            const result = await pool.query(query, values);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            // A course taken off a student's list: drop its grade (which is what
            // bills it) and take them out of that course's batches, so the
            // course stops for real. Bills already issued stay as they are.
            if (before && String(before.role).toLowerCase() === 'student' && userData.courses !== undefined) {
                const norm = (c) => String(c).trim().toLowerCase();
                const now = new Set(safeJsonArray(result.rows[0].courses).map(norm));
                const removed = safeJsonArray(before.courses).filter(c => !now.has(norm(c)));
                if (removed.length) {
                    const ids = (await pool.query('SELECT id FROM courses WHERE LOWER(name) = ANY($1::text[])',
                        [removed.map(norm)])).rows.map(r => r.id);
                    if (ids.length) {
                        await pool.query('DELETE FROM student_course_grades WHERE student_id = $1 AND course_id = ANY($2::int[])', [id, ids]);
                        await pool.query(
                            `UPDATE batches SET student_ids = array_remove(student_ids, $1::int), updated_at = NOW()
                              WHERE course_id = ANY($2::int[]) AND $1::int = ANY(student_ids)`, [id, ids]);
                        console.log(`[Users] ${id}: removed course(s) ${removed.join(', ')} — grade and batch cleared`);
                    }
                }
            }
            // A changed joining date re-prices this month's unpaid bill (pro-rata or full).
            // A changed joining date re-prices the unpaid bills it affects: this
            // month's (pro-rata or full) and earlier months'. Only when the date
            // really changed — the edit form sends it on every save.
            const dayOf = (v) => (v ? toDateStr(parseLocalDate(v)) : null);
            if (userData.date_of_joining !== undefined && String(before?.role || '').toLowerCase() === 'student'
                && dayOf(before.date_of_joining) !== dayOf(result.rows[0].date_of_joining)) {
                try { await repriceStudentMonth(Number(id)); } catch (e) { console.error('[Joining date] re-price failed:', e.message); }
                try { await repriceStudentEarlierMonths(Number(id)); } catch (e) { console.error('[Joining date] earlier months failed:', e.message); }
            }
            if ((userData.date_of_joining !== undefined || userData.status !== undefined) && String(before?.role || '').toLowerCase() === 'student') {
                await billStudentNow(Number(id));
            }
            res.json((await attachContactEmails([parseUserData(result.rows[0])]))[0]);
        } catch (error) {
            console.error('Error updating user:', error);
            res.status(500).json({ message: 'Server error updating user.' });
        }
    });

    // Soft delete user
    app.delete('/api/users/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'UPDATE users SET is_deleted = true, updated_at = NOW() WHERE id = $1 RETURNING *',
                [id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json({ message: 'User deleted successfully' });
        } catch (error) {
            console.error('Error deleting user:', error);
            res.status(500).json({ message: 'Server error deleting user.' });
        }
    });

    // Get trashed users
    app.get('/api/users/trashed/all', ensureAdmin, async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM users WHERE is_deleted = true ORDER BY updated_at DESC');
            // Soft delete stamps updated_at; there is no deleted_at column.
            const users = result.rows.map(r => ({ ...parseUserData(r), deleted_at: r.updated_at }));
            res.json(await attachContactEmails(users));
        } catch (error) {
            console.error('Error fetching trashed users:', error);
            res.status(500).json({ message: 'Server error fetching trashed users.' });
        }
    });

    // Restore user
    // Office approves a self-registered family: the student (and the parent
    // login made with them) become active and the family is told to sign in.
    // Existing students who look like the same child as a new sign-up: same
    // name, or same date of birth with the same first name (families sometimes
    // register again with another phone number).
    const possibleDuplicates = async (u) => {
        const name = String(u.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!name) return [];
        const first = name.replace(/^[a-z]{1,2}[.\s]+/i, '').split(' ')[0] || name;
        return (await pool.query(
            `SELECT id, user_id, COALESCE(display_name, name) AS name, contact_number AS phone, to_char(dob, 'YYYY-MM-DD') AS dob, status
               FROM users WHERE id <> $1 AND is_deleted = false AND LOWER(TRIM(role)) = 'student'
                AND (LOWER(REGEXP_REPLACE(TRIM(name), '\\s+', ' ', 'g')) = $2
                     OR ($3::date IS NOT NULL AND dob = $3::date AND LOWER(name) LIKE '%' || $4 || '%'))
              ORDER BY created_at LIMIT 5`, [u.id, name, u.dob || null, first])).rows;
    };
    // Tell the admins a family registered itself (and whether it looks like a repeat).
    const announceSignup = async (u, via) => {
        try {
            const dups = await possibleDuplicates(u);
            const hint = dups.length ? ` Possible duplicate of ${dups.map(d => `${d.name} (${d.user_id}, ${d.phone || 'no phone'})`).join(', ')}.` : '';
            for (const a of await getActiveAdmins()) createNotificationForUser(a.id, 'New sign-up to review',
                `${u.name} (${u.contact_number || 'no phone'}) registered from the ${via}.${hint} Approve or reject it under Sign-ups.`, 'Info', 'admin');
        } catch (e) { console.error('[Signup] announce failed:', e.message); }
    };

    // Sign-ups waiting for approval, with any look-alike existing students.
    app.get('/api/admin/signups', ensureAdmin, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT u.id, u.user_id, COALESCE(u.display_name, u.name) AS name, u.contact_number AS phone, u.email,
                        to_char(u.dob, 'YYYY-MM-DD') AS dob, u.father_name, u.mother_name, u.courses, u.class_preference,
                        u.registered_via, u.created_at, u.parent_id, p.name AS parent_name
                   FROM users u LEFT JOIN users p ON p.id = u.parent_id
                  WHERE u.is_deleted = false AND LOWER(COALESCE(u.status, '')) = 'pending' AND LOWER(TRIM(u.role)) = 'student'
                  ORDER BY u.created_at`)).rows;
            for (const r of rows) {
                r.courses = safeJsonArray(r.courses);
                r.email = isPlaceholderEmail(r.email) ? null : r.email;
                r.duplicates = await possibleDuplicates({ id: r.id, name: r.name, dob: r.dob });
            }
            res.json(rows);
        } catch (error) {
            console.error('Error listing sign-ups:', error);
            res.status(500).json({ message: 'Server error listing sign-ups.' });
        }
    });

    // Reject a sign-up (a duplicate, or not a real student): it is removed;
    // a parent record made only for it goes too. Only while it is waiting.
    app.post('/api/users/:id/reject', ensureAdmin, async (req, res) => {
        try {
            const u = (await pool.query(`SELECT * FROM users WHERE id = $1 AND is_deleted = false`, [req.params.id])).rows[0];
            if (!u) return res.status(404).json({ message: 'Sign-up not found.' });
            if (String(u.status || '').toLowerCase() !== 'pending') return res.status(409).json({ message: 'Only a sign-up awaiting approval can be rejected.' });
            await pool.query(`UPDATE users SET is_deleted = true, updated_at = NOW() WHERE id = $1`, [u.id]);
            let parentRemoved = false;
            if (u.parent_id) {
                const others = (await pool.query(`SELECT 1 FROM users WHERE parent_id = $1 AND is_deleted = false LIMIT 1`, [u.parent_id])).rows.length;
                const parent = (await pool.query(`SELECT status, role FROM users WHERE id = $1 AND is_deleted = false`, [u.parent_id])).rows[0];
                if (!others && parent && String(parent.status || '').toLowerCase() === 'pending') {
                    await pool.query(`UPDATE users SET is_deleted = true, updated_at = NOW() WHERE id = $1`, [u.parent_id]);
                    parentRemoved = true;
                }
            }
            res.json({ ok: true, parent_removed: parentRemoved });
        } catch (error) {
            console.error('Error rejecting sign-up:', error);
            res.status(500).json({ message: 'Server error rejecting the sign-up.' });
        }
    });

    app.post('/api/users/:id/approve', ensureAdmin, async (req, res) => {
        try {
            const u = (await pool.query('SELECT * FROM users WHERE id = $1 AND is_deleted = false', [req.params.id])).rows[0];
            if (!u) return res.status(404).json({ message: 'Student not found.' });
            const ids = [Number(u.id)];
            if (u.parent_id) ids.push(Number(u.parent_id));
            const siblings = (await pool.query(`SELECT id FROM users WHERE parent_id = $1 AND is_deleted = false AND LOWER(COALESCE(status, '')) = 'pending'`, [u.parent_id || u.id])).rows;
            for (const sbl of siblings) ids.push(Number(sbl.id));
            await pool.query(`UPDATE users SET status = 'active', updated_at = NOW() WHERE id = ANY($1::int[]) AND LOWER(COALESCE(status, '')) = 'pending'`, [ids]);
            for (const sid of ids) await billStudentNow(sid);
            res.json({ ok: true, activated: ids.length });
            try {
                await notifyAboutStudent(u.id, 'Welcome to Nadanaloga!', `Your registration is approved. Sign in with your phone number and the password you chose. We will contact you about a free demo class and timings.`, 'registration.welcome');
            } catch (e) { console.error('[Approve] notify failed:', e.message); }
        } catch (error) {
            console.error('Error approving sign-up:', error);
            res.status(500).json({ message: 'Server error approving the sign-up.' });
        }
    });

    // Family logins: one row per family (everyone on one phone number, plus
    // their children) and per teacher — who they are, the number they sign in
    // with, whether they still use the default password or set their own (the
    // password itself is never readable), awaiting approval, and when they last
    // signed in. Admin resets to the default or approves from this list.
    app.get('/api/admin/logins', ensureAdmin, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT id, user_id, COALESCE(display_name, name) AS name, role, contact_number, email, parent_id,
                        LOWER(COALESCE(status, 'active')) AS status, must_change_password, last_login_at, last_login_client,
                        COALESCE(login_count, 0) AS login_count, registered_via, created_at
                   FROM users WHERE is_deleted = false AND LOWER(TRIM(role)) IN ('student', 'parent', 'teacher')`)).rows;
            const byId = new Map(rows.map(r => [Number(r.id), r]));
            const key10 = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-10) : null; };
            const groupOf = (r) => {
                const parent = r.parent_id ? byId.get(Number(r.parent_id)) : null;
                const k = key10((parent || r).contact_number);
                return k ? `p:${k}` : `u:${parent ? parent.id : r.id}`;
            };
            const groups = new Map();
            for (const r of rows) {
                const g = groupOf(r);
                if (!groups.has(g)) groups.set(g, []);
                groups.get(g).push(r);
            }
            const placeholder = (e) => String(e || '').toLowerCase().endsWith('.nadanaloga.local');
            const out = [];
            for (const [g, list] of groups) {
                const students = list.filter(r => String(r.role).toLowerCase() === 'student');
                const teachers = list.filter(r => String(r.role).toLowerCase() === 'teacher');
                if (!students.length && !teachers.length) continue;
                // Rows someone can sign in with: a real email, or a record alone on its number.
                const logins = list.filter(r => !r.parent_id || !placeholder(r.email));
                const signedAt = list.map(r => r.last_login_at).filter(Boolean).sort((x, y) => new Date(y) - new Date(x))[0] || null;
                const last = signedAt ? list.find(r => r.last_login_at && new Date(r.last_login_at).getTime() === new Date(signedAt).getTime()) : null;
                const own = logins.some(r => r.must_change_password === false);
                const pending = students.some(r => r.status === 'pending');
                const inactive = students.length > 0 && students.every(r => r.status !== 'active' && r.status !== 'pending');
                const first = students[0] || teachers[0];
                out.push({
                    key: g,
                    kind: teachers.length ? (students.length ? 'teacher_family' : 'teacher') : 'family',
                    phone: (logins[0] || first).contact_number || null,
                    login_name: (logins.find(r => !r.parent_id) || first).name,
                    students: students.map(r => ({ id: Number(r.id), user_id: r.user_id, name: r.name, status: r.status })),
                    teachers: teachers.map(r => ({ id: Number(r.id), user_id: r.user_id, name: r.name })),
                    password: own ? 'own' : 'default',
                    pending, inactive,
                    signed_in: !!signedAt,
                    last_login_at: signedAt,
                    last_login_client: last ? last.last_login_client : null,
                    login_count: list.reduce((n, r) => n + Number(r.login_count || 0), 0),
                    registered_via: (students.find(r => r.registered_via) || {}).registered_via || null,
                    reset_id: Number((students[0] || teachers[0]).id),
                    // A teacher's own login is reset on its own (the family reset covers parents/students).
                    teacher_reset_id: teachers[0] ? Number(teachers[0].id) : null,
                    teacher_password: teachers[0] ? (teachers[0].must_change_password === false ? 'own' : 'default') : null,
                    approve_id: pending ? Number(students.find(r => r.status === 'pending').id) : null,
                });
            }
            out.sort((x, y) => String(x.login_name || '').localeCompare(String(y.login_name || '')));
            const fam = out.filter(r => r.kind !== 'teacher' && !r.inactive);
            const counts = {
                families: fam.length,
                students: fam.reduce((n, r) => n + r.students.length, 0),
                signed_in: fam.filter(r => r.signed_in).length,
                never_signed_in: fam.filter(r => !r.signed_in && !r.pending).length,
                default_password: fam.filter(r => r.password === 'default' && !r.pending).length,
                own_password: fam.filter(r => r.password === 'own').length,
                pending: fam.filter(r => r.pending).length,
                teachers: out.filter(r => r.kind !== 'family').length,
                teachers_signed_in: out.filter(r => r.kind !== 'family' && r.signed_in).length,
            };
            res.json({ default_password: process.env.DEFAULT_FAMILY_PASSWORD || 'nadanaloga123', counts, rows: out });
        } catch (error) {
            console.error('Error listing logins:', error);
            res.status(500).json({ message: 'Server error listing family logins.' });
        }
    });

    app.post('/api/users/:id/reset-password', ensureAdmin, async (req, res) => {
        try {
            const u = (await pool.query('SELECT id, role, contact_number FROM users WHERE id = $1 AND is_deleted = false', [req.params.id])).rows[0];
            if (!u) return res.status(404).json({ message: 'User not found.' });
            if (String(u.role || '').toLowerCase() === 'admin') return res.status(403).json({ message: 'Admin passwords are changed by the admin themselves.' });
            const hash = await bcrypt.hash(process.env.DEFAULT_FAMILY_PASSWORD || 'nadanaloga123', 10);
            const digits = String(u.contact_number || '').replace(/\D/g, '');
            const r = digits.length >= 7 && String(u.role || '').toLowerCase() !== 'teacher'
                ? await pool.query(
                    `UPDATE users SET password = $1, must_change_password = true, updated_at = NOW()
                      WHERE is_deleted = false AND LOWER(role) IN ('parent', 'student') AND ${phoneMatchSql('$2')} RETURNING id`, [hash, digits])
                : await pool.query('UPDATE users SET password = $1, must_change_password = true, updated_at = NOW() WHERE id = $2 RETURNING id', [hash, u.id]);
            console.log(`[Password] ${req.session.user.name || 'Admin'} reset ${r.rows.length} login(s) for user ${u.id} to the default password`);
            res.json({ ok: true, accounts: r.rows.length });
        } catch (error) {
            console.error('Error resetting password:', error);
            res.status(500).json({ message: 'Server error resetting the password.' });
        }
    });

    app.post('/api/users/:id/restore', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'UPDATE users SET is_deleted = false, updated_at = NOW() WHERE id = $1 RETURNING *',
                [id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json(parseUserData(result.rows[0]));
        } catch (error) {
            console.error('Error restoring user:', error);
            res.status(500).json({ message: 'Server error restoring user.' });
        }
    });

    // Permanently delete user
    // Removes a user for good, with everything that hangs on them. Returns
    // false when there is no such user. Their bills go too (and with the
    // bills, the payments recorded against them).
    const permanentlyDeleteUser = async (id) => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Helper: use SAVEPOINT so a failed query doesn't abort the transaction
            let spCounter = 0;
            const safeQuery = async (sql, params) => {
                const sp = `sp_${++spCounter}`;
                try {
                    await client.query(`SAVEPOINT ${sp}`);
                    await client.query(sql, params);
                    await client.query(`RELEASE SAVEPOINT ${sp}`);
                } catch (e) {
                    await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
                    console.log(`[Delete] Skipped (${sp}): ${e.message}`);
                }
            };

            // Remove user from batch student_ids arrays
            await safeQuery(
                `UPDATE batches SET student_ids = array_remove(student_ids, $1) WHERE $1 = ANY(student_ids)`,
                [parseInt(id)]
            );

            // Nullify references in batches and events
            await safeQuery('UPDATE batches SET teacher_id = NULL WHERE teacher_id = $1', [id]);
            await safeQuery('UPDATE events SET created_by = NULL WHERE created_by = $1', [id]);

            // Explicitly delete from ALL tables that reference users
            await safeQuery('DELETE FROM notifications WHERE user_id = $1', [id]);
            await safeQuery('DELETE FROM notifications WHERE recipient_id = $1', [id]);
            await safeQuery('DELETE FROM event_notifications WHERE user_id = $1', [id]);
            await safeQuery('DELETE FROM user_fcm_tokens WHERE user_id = $1', [id]);
            await safeQuery('DELETE FROM invoices WHERE student_id = $1', [id]);
            await safeQuery('DELETE FROM salaries WHERE user_id = $1', [id]);
            await safeQuery('DELETE FROM salary_payments WHERE user_id = $1', [id]);
            await safeQuery('DELETE FROM event_responses WHERE user_id = $1', [id]);

            // Now delete the user
            const result = await client.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                await client.query('ROLLBACK');
                return false;
            }
            await client.query('COMMIT');
            return true;
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            throw error;
        } finally {
            client.release();
        }
    };

    app.delete('/api/users/:id/permanent', ensureSuperAdmin, async (req, res) => {
        try {
            if (!(await permanentlyDeleteUser(req.params.id))) return res.status(404).json({ message: 'User not found' });
            res.json({ message: 'User permanently deleted' });
        } catch (error) {
            console.error('Error permanently deleting user:', error);
            res.status(500).json({ message: 'Server error permanently deleting user.', error: error.message });
        }
    });

    // Trash -> Delete all (super admin). Everything in the trash goes for
    // good, EXCEPT anyone with a payment on record: deleting them would also
    // delete their receipts and lower the money already counted as collected,
    // so those are kept and can only be deleted one at a time, knowingly.
    const deleteFromTrash = async (req, onlyIds) => {
        const trashed = (await pool.query(
            `SELECT u.id,
                    EXISTS (SELECT 1 FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
                             WHERE i.student_id = u.id AND p.status = 'approved') AS has_payments
               FROM users u WHERE u.is_deleted = true
                AND COALESCE(u.is_super_admin, false) = false
                AND ($1::int[] IS NULL OR u.id = ANY($1::int[]))
              ORDER BY u.parent_id NULLS LAST, u.id`, [onlyIds])).rows;
        let deleted = 0, failed = 0;
        const kept = trashed.filter(u => u.has_payments).length;
        for (const u of trashed) {
            if (u.has_payments) continue;
            try { if (await permanentlyDeleteUser(u.id)) deleted++; }
            catch (e) { failed++; console.error(`[Trash] could not delete ${u.id}:`, e.message); }
        }
        console.log(`[Trash] delete ${onlyIds ? 'selected' : 'all'} by ${req.session.user.id}: ${deleted} deleted, ${kept} kept (payments), ${failed} failed`);
        return { deleted, kept_with_payments: kept, failed };
    };
    const idList = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];

    app.delete('/api/users/trashed/all', ensureSuperAdmin, async (req, res) => {
        try {
            res.json(await deleteFromTrash(req, null));
        } catch (error) {
            console.error('Error emptying trash:', error);
            res.status(500).json({ message: 'Server error emptying the trash.' });
        }
    });

    // Trash -> Delete selected (super admin): the same rule, for the ticked ones only.
    app.post('/api/users/trashed/delete-selected', ensureSuperAdmin, async (req, res) => {
        try {
            const ids = idList(req.body && req.body.ids);
            if (!ids.length) return res.status(400).json({ message: 'Select at least one record.' });
            res.json(await deleteFromTrash(req, ids));
        } catch (error) {
            console.error('Error deleting selected from trash:', error);
            res.status(500).json({ message: 'Server error deleting the selected records.' });
        }
    });

    // Change password
    app.put('/api/users/:id/change-password', async (req, res) => {
        try {
            const { id } = req.params;
            const { current_password, new_password } = req.body;

            if (!current_password || !new_password) {
                return res.status(400).json({ message: 'Current password and new password are required.' });
            }
            if (new_password.length < 6) {
                return res.status(400).json({ message: 'New password must be at least 6 characters.' });
            }

            const userResult = await pool.query('SELECT password FROM users WHERE id = $1', [id]);
            if (userResult.rows.length === 0) {
                return res.status(404).json({ message: 'User not found.' });
            }

            const isMatch = await bcrypt.compare(current_password, userResult.rows[0].password);
            if (!isMatch) {
                return res.status(401).json({ message: 'Current password is incorrect.' });
            }

            const hashedPassword = await bcrypt.hash(new_password, 10);
            await pool.query('UPDATE users SET password = $1, must_change_password = false, updated_at = NOW() WHERE id = $2', [hashedPassword, id]);

            res.json({ message: 'Password changed successfully.' });
        } catch (error) {
            console.error('Error changing password:', error);
            res.status(500).json({ message: 'Server error changing password.' });
        }
    });

    // First-login: the signed-in user sets a new password (no current password
    // needed — they just authenticated). Clears the must_change_password flag.
    // Switch the active profile within one login (teacher <-> student <-> child).
    // Only profiles that this login unlocked (recorded in the session at /api/login)
    // are allowed, so a session can never jump to an unrelated account. Rebinds
    // req.session.user so every subsequent API call acts as the chosen profile.
    app.post('/api/switch-profile', ensureAuthenticated, async (req, res) => {
        try {
            const profileId = Number(req.body.profile_id);
            const allowed = (req.session.profileIds || []).map(Number);
            if (!Number.isInteger(profileId) || !allowed.includes(profileId)) {
                return res.status(403).json({ message: 'That profile is not available for this login.' });
            }
            const row = (await pool.query(
                'SELECT * FROM users WHERE id = $1 AND is_deleted = false', [profileId]
            )).rows[0];
            if (!row) return res.status(404).json({ message: 'Profile not found.' });

            delete row.password;
            if (row.role) {
                row.role = row.role.charAt(0).toUpperCase() + row.role.slice(1).toLowerCase();
            }
            const parsed = {
                ...row,
                courses: safeJsonArray(row.courses),
                course_expertise: safeJsonArray(row.course_expertise),
            };
            // This profile's own children (a parent switching to themselves gets them).
            const kids = (await pool.query(
                'SELECT id, display_name, name, grade, courses, photo_url, status FROM users WHERE parent_id = $1 AND is_deleted = false ORDER BY display_name',
                [row.id]
            )).rows;
            if (kids.length > 0) {
                parsed.students = kids.map(c => ({ ...c, courses: safeJsonArray(c.courses) }));
            }
            // Keep the full picker available after switching.
            parsed.profiles = req.session.profiles || [];

            req.session.user = parsed;
            applySessionLength(req, parsed);
            res.json(parsed);
        } catch (error) {
            console.error('Switch profile error:', error);
            res.status(500).json({ message: 'Server error switching profile.' });
        }
    });

    // Why can't this phone log in? Admin-only diagnostic. Reports what the
    // server sees for a number — never password hashes, only whether an account
    // is usable. Covers the real causes: number stored with a country code /
    // leading zero, the account being deleted, or the phone existing ONLY on
    // child profiles (children get a random placeholder password and can never
    // log in themselves — the parent logs in and sees them).
    app.get('/api/admin/phone-diagnostic', ensureAdmin, async (req, res) => {
        try {
            const raw = String(req.query.phone || '');
            const digits = raw.replace(/\D/g, '');
            if (!digits) return res.status(400).json({ message: 'Pass ?phone=...' });
            const rows = (await pool.query(
                `SELECT id, name, email, role, contact_number, parent_id, is_primary,
                        is_deleted, must_change_password,
                        (email LIKE '%.nadanaloga.local') AS is_child_placeholder
                 FROM users WHERE ${phoneMatchSql('$1')}
                 ORDER BY is_deleted, parent_id NULLS FIRST, id`,
                [digits]
            )).rows;
            const accounts = rows.map(r => {
                const stored = String(r.contact_number || '');
                const sto = stored.replace(/\D/g, '');
                const canLogIn = !r.is_deleted && !r.parent_id && !r.is_child_placeholder;
                return {
                    id: r.id, name: r.name, role: r.role,
                    stored_number: stored,
                    matches_exactly: sto === digits,
                    matched_by_last10: sto !== digits,
                    is_deleted: r.is_deleted,
                    is_child_profile: !!r.parent_id || r.is_child_placeholder,
                    must_change_password: r.must_change_password === true,
                    can_log_in: canLogIn,
                    reason: r.is_deleted ? 'Account is deleted'
                        : (r.parent_id || r.is_child_placeholder)
                            ? 'Child profile — has no login of its own; the parent logs in'
                            : 'Can log in (if the password is correct)',
                };
            });
            res.json({
                typed: raw, digits,
                found: accounts.length,
                can_log_in_count: accounts.filter(a => a.can_log_in).length,
                summary: accounts.length === 0
                    ? 'No account has this number. Check the number saved on the student/teacher record.'
                    : accounts.some(a => a.can_log_in)
                        ? 'An account with this number can log in — if it still fails, the password is wrong (use Forgot password or reset it from the admin).'
                        : 'This number exists but only on profiles that cannot log in (see reason per account).',
                accounts,
            });
        } catch (error) {
            console.error('Phone diagnostic error:', error);
            res.status(500).json({ message: 'Server error running the diagnostic.' });
        }
    });

    // --- Household (one phone number = one household) ---
    // Everything the home overview needs in one call: each member as a card —
    // students enriched with courses/batches/grades, plus the teacher role if any.
    app.get('/api/household', ensureAuthenticated, async (req, res) => {
        try {
            const { profiles, studentIds, teacher } = await householdFor(req);
            const gradeMap = new Map();
            const batchMap = new Map();
            if (studentIds.length > 0) {
                // Per-student grade summary (course, grade, fee, discount) — same shape
                // the admin student list uses.
                const gradeRows = await pool.query(
                    `SELECT scg.student_id, c.name AS course_name, g.name AS grade_name,
                            ${STUDENT_FEE_SQL} AS monthly_fee, ${STUDENT_CURRENCY_SQL} AS currency,
                            (SELECT sd.discount_percentage FROM student_discounts sd
                             WHERE sd.student_id = scg.student_id AND sd.course_id = scg.course_id AND sd.is_active = TRUE
                             ORDER BY CASE WHEN sd.discount_type = 'batch' THEN 1 ELSE 2 END, sd.discount_percentage DESC
                             LIMIT 1) AS discount_percentage
                     FROM student_course_grades scg LEFT JOIN users su ON su.id = scg.student_id
                     LEFT JOIN courses c ON scg.course_id = c.id
                     LEFT JOIN grades g ON scg.grade_id = g.id
                     WHERE scg.student_id = ANY($1)`, [studentIds]);
                for (const r of gradeRows.rows) {
                    if (!gradeMap.has(r.student_id)) gradeMap.set(r.student_id, []);
                    const fee = Number(r.monthly_fee || 0);
                    const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
                    gradeMap.get(r.student_id).push({
                        course_name: r.course_name,
                        grade_name: r.grade_name,
                        monthly_fee: fee,
                        currency: r.currency,
                        discount_percentage: pct,
                        net_amount: pct > 0 ? fee - (fee * pct) / 100 : fee,
                    });
                }
                const batchRows = await pool.query('SELECT batch_name, student_ids FROM batches');
                for (const b of batchRows.rows) {
                    for (const sid of (Array.isArray(b.student_ids) ? b.student_ids : [])) {
                        if (!batchMap.has(sid)) batchMap.set(sid, []);
                        batchMap.get(sid).push(b.batch_name);
                    }
                }
            }
            let teacherDetail = null;
            if (teacher) {
                const t = (await pool.query(
                    'SELECT course_expertise FROM users WHERE id = $1', [teacher.id]
                )).rows[0];
                teacherDetail = { ...teacher, course_expertise: safeJsonArray(t ? t.course_expertise : null) };
            }
            const members = profiles.map(p => ({
                ...p,
                course_grades: gradeMap.get(p.id) || [],
                batch_names: batchMap.get(p.id) || [],
            }));
            res.json({ members, teacher: teacherDetail, student_count: studentIds.length });
        } catch (error) {
            console.error('Error building household:', error);
            res.status(500).json({ message: 'Server error building household.' });
        }
    });

    // Household fees for the home "bill card" (Airtel-style) + drilldown:
    // this month's generated / paid / due across every student, a per-student
    // breakdown, and each student's invoices (all statuses) for drilldown.
    // `period` uses the same MONTH_NAMES format generateMonthlyInvoices writes.
    app.get('/api/household/fees', ensureAuthenticated, async (req, res) => {
        try {
            const { studentIds, nameById } = await householdFor(req);
            const now = new Date();
            const period = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
            if (studentIds.length === 0) {
                return res.json({ period, total_generated: 0, total_paid: 0, total_due: 0,
                    has_bill: false, all_paid: false, due_date: null, students: [],
                    currency: 'INR', currency_symbol: '₹', overseas: false,
                    online_payments_enabled: false });
            }
            // An overseas family (any student billed in a foreign currency) pays
            // online by card; Indian families upload a UPI screenshot.
            const householdCurrency = (await pool.query(
                `SELECT billing_currency FROM users WHERE id = ANY($1) AND COALESCE(billing_currency, 'INR') <> 'INR' LIMIT 1`,
                [studentIds])).rows[0]?.billing_currency || 'INR';
            const overseas = householdCurrency !== 'INR';
            const invRes = await pool.query(
                `SELECT i.id, i.student_id, i.course_name, i.amount, i.currency, i.status, i.billing_period,
                        i.issue_date, i.due_date, i.payment_details, i.prorated_from,
                        i.original_amount, i.discount_percentage, i.discount_amount, i.adjustment_amount, i.adjustment_reason,
                        p.receipt_number, p.payment_method, p.paid_at, p.collected_by_name,
                        lp.status AS proof_status, lp.notes AS proof_note, lp.submitted_at AS proof_submitted_at
                 FROM invoices i
                 LEFT JOIN LATERAL (
                     SELECT receipt_number, payment_method, paid_at, collected_by_name FROM invoice_payments
                     WHERE invoice_id = i.id AND status = 'approved' ORDER BY id DESC LIMIT 1
                 ) p ON true
                 -- The latest proof the family sent: 'submitted' = waiting for
                 -- the academy to check it, 'rejected' = not accepted (notes say why).
                 LEFT JOIN LATERAL (
                     SELECT status, notes, submitted_at FROM invoice_payments
                     WHERE invoice_id = i.id ORDER BY id DESC LIMIT 1
                 ) lp ON true
                 WHERE i.student_id = ANY($1)
                 ORDER BY i.issue_date DESC NULLS LAST, i.id DESC`, [studentIds]);
            const byStudent = new Map();
            for (const sid of studentIds) {
                byStudent.set(sid, {
                    student_id: sid, student_name: nameById[sid] || 'Student',
                    month_generated: 0, month_paid: 0, month_due: 0, invoices: [],
                });
            }
            let totalGenerated = 0, totalPaid = 0, totalDue = 0, totalVerifying = 0, earliestDue = null;
            // Unpaid bills outside this month: extra bills (costumes, uniforms…)
            // and anything left from earlier months.
            let otherDue = 0, otherBills = 0;
            for (const inv of invRes.rows) {
                const s = byStudent.get(inv.student_id);
                if (!s) continue;
                const amt = Number(inv.amount || 0);
                const status = String(inv.status || '').toLowerCase();
                const num = (v) => (v === null || v === undefined ? null : Number(v));
                s.invoices.push({ ...inv, amount: amt, status,
                    original_amount: num(inv.original_amount), discount_percentage: num(inv.discount_percentage),
                    discount_amount: num(inv.discount_amount) });
                if (inv.billing_period !== period && status !== 'paid' && status !== 'waived') { otherDue += amt; otherBills += 1; }
                if (inv.billing_period === period) {
                    s.month_generated += amt; totalGenerated += amt;
                    if (status === 'paid' || status === 'waived') { s.month_paid += amt; totalPaid += amt; }
                    else {
                        s.month_due += amt; totalDue += amt;
                        // Screenshot sent, waiting for the academy to confirm.
                        if (String(inv.proof_status || '').toLowerCase() === 'submitted') totalVerifying += amt;
                        if (inv.due_date && (!earliestDue || new Date(inv.due_date) < new Date(earliestDue))) {
                            earliestDue = inv.due_date;
                        }
                    }
                }
            }
            const feePayMode = String((await readAppSettings({ fee_pay_mode: APP_VERSION_KEYS.fee_pay_mode })).fee_pay_mode || 'upload').toLowerCase();
            res.json({
                period,
                total_generated: totalGenerated,
                total_paid: totalPaid,
                total_due: totalDue,
                total_verifying: totalVerifying,
                other_due: otherDue,
                other_bills: otherBills,
                has_bill: totalGenerated > 0,
                all_paid: totalGenerated > 0 && totalDue === 0,
                due_date: earliestDue,
                students: Array.from(byStudent.values()),
                // The app hides "Pay online" when this is false and offers to
                // upload a UPI receipt instead. Online payment is on only when
                // Razorpay keys exist AND Admin -> App update "Fee payment mode"
                // is 'razorpay' — keys alone (e.g. test keys) must not bring
                // back a Pay button while families upload screenshots.
                currency: householdCurrency,
                currency_symbol: CURRENCY_SYMBOLS[householdCurrency] || `${householdCurrency} `,
                overseas,
                online_payments_enabled: razorpayConfigured() && (overseas || feePayMode === 'razorpay'),
                // Pay-by-UPI details (Admin -> App update); not for overseas families.
                upi: overseas ? null : await (async () => {
                    const st = await readAppSettings({
                        upi_id: APP_VERSION_KEYS.upi_id, upi_payee_name: APP_VERSION_KEYS.upi_payee_name,
                        upi_merchant_code: APP_VERSION_KEYS.upi_merchant_code, upi_txn_ref: APP_VERSION_KEYS.upi_txn_ref,
                        upi_prefill_amount: APP_VERSION_KEYS.upi_prefill_amount,
                        upi_qr_text: APP_VERSION_KEYS.upi_qr_text,
                        upi_app_links: APP_VERSION_KEYS.upi_app_links,
                        upi_button_id: APP_VERSION_KEYS.upi_button_id,
                        upi_button_name: APP_VERSION_KEYS.upi_button_name,
                        fee_pay_mode: APP_VERSION_KEYS.fee_pay_mode,
                    });
                    // Extra link parameters the app appends as-is (merchant code, reference).
                    const extra = {};
                    if (String(st.upi_merchant_code || '').trim()) extra.mc = String(st.upi_merchant_code).trim();
                    if (String(st.upi_txn_ref || '').trim()) extra.tr = String(st.upi_txn_ref).trim();
                    return { id: st.upi_id, name: st.upi_payee_name, extra,
                        prefill_amount: String(st.upi_prefill_amount || '').toLowerCase() === 'yes',
                        qr_text: String(st.upi_qr_text || '').trim(),
                        app_links: String(st.upi_app_links || '').toLowerCase() === 'yes',
                        // A separate ID for the buttons: a plain person-to-person
                        // link with the amount and note filled in.
                        mode: ['upi', 'razorpay'].includes(String(st.fee_pay_mode || '').toLowerCase()) ? String(st.fee_pay_mode).toLowerCase() : 'upload',
                        button: String(st.upi_button_id || '').trim()
                            ? { id: String(st.upi_button_id).trim(), name: String(st.upi_button_name || st.upi_payee_name || '').trim() }
                            : null };
                })(),
            });
        } catch (error) {
            console.error('Error building household fees:', error);
            res.status(500).json({ message: 'Server error building household fees.' });
        }
    });

    // ===================== Fees Management (admin) =====================
    // Starts from STUDENTS, not bills: every active student appears, with this
    // month's status — so nobody is invisible just because they have no bill.
    const billDateStr = (v) => (v ? toDateStr(parseLocalDate(v)) : null);

    // Students with unpaid bills in two or more months (any months, whatever
    // month the office is looking at): the ones who keep not paying.
    const feeArrears = async () => {
        const unpaid = (await pool.query(`
            SELECT i.student_id, i.billing_period, i.amount::float AS amount, i.due_date,
                   COALESCE(u.display_name, u.name) AS name, u.user_id, u.contact_number AS phone, pu.name AS parent_name,
                   (u.is_deleted OR (u.status IS NOT NULL AND LOWER(u.status) <> 'active')) AS inactive
              FROM invoices i
              JOIN users u ON u.id = i.student_id
              LEFT JOIN users pu ON pu.id = u.parent_id
             WHERE LOWER(COALESCE(i.status, '')) NOT IN ('paid', 'waived', 'cancelled', 'held') AND i.amount > 0`)).rows;
        // "December 2026" -> 2026 * 12 + 11, so months sort and can be counted in a row.
        const monthIndex = (p) => {
            const [m, y] = String(p || '').split(' ');
            const mi = MONTH_NAMES.indexOf(m);
            return mi < 0 || !Number(y) ? null : Number(y) * 12 + mi;
        };
        const byStudent = new Map();
        for (const r of unpaid) {
            const idx = monthIndex(r.billing_period);
            if (idx == null) continue;
            const s = byStudent.get(r.student_id) || {
                student_id: Number(r.student_id), name: r.name, user_id: r.user_id, phone: r.phone, parent_name: r.parent_name,
                inactive: !!r.inactive, amount: 0, bills: 0, idx: new Map(), oldest_due: null,
            };
            s.amount += Number(r.amount || 0); s.bills++;
            s.idx.set(idx, r.billing_period);
            const due = r.due_date ? billDateStr(r.due_date) : null;
            if (due && (!s.oldest_due || due < s.oldest_due)) s.oldest_due = due;
            byStudent.set(r.student_id, s);
        }
        const list = [...byStudent.values()].filter(s => s.idx.size >= 2);
        const lastPaid = new Map();
        if (list.length) {
            for (const r of (await pool.query(`
                SELECT i.student_id, MAX(p.paid_at) AS paid_at
                  FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
                 WHERE p.status = 'approved' AND p.reversed_at IS NULL AND i.student_id = ANY($1::int[])
                 GROUP BY 1`, [list.map(s => s.student_id)])).rows) lastPaid.set(Number(r.student_id), r.paid_at);
        }
        const students = list.map(({ idx, ...s }) => {
            const keys = [...idx.keys()].sort((a, b) => a - b);
            // Months in a row, counting back from the latest unpaid month.
            let run = 1;
            for (let k = keys.length - 1; k > 0 && keys[k] - keys[k - 1] === 1; k--) run++;
            return { ...s, months: keys.map(k => idx.get(k)), month_count: keys.length, in_a_row: run,
                last_paid_at: lastPaid.get(s.student_id) || null };
        }).sort((a, b) => b.month_count - a.month_count || b.amount - a.amount);
        return { students, count: students.length, amount: students.reduce((t, s) => t + s.amount, 0) };
    };

    app.get('/api/fees/roster', ensureAdmin, async (req, res) => {
        try {
            const now = new Date();
            const period = String(req.query.period || `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`);
            const todayStr = toDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
            const courseId = req.query.course_id ? Number(req.query.course_id) : null;
            const batchId = req.query.batch_id ? Number(req.query.batch_id) : null;
            const statusFilter = String(req.query.status || '').toLowerCase();
            const q = String(req.query.search || '').trim().toLowerCase();
            const qDigits = q.replace(/\D/g, '');

            const invRows = (await pool.query(`
                SELECT i.id, i.student_id, i.course_id, i.batch_id, i.course_name, i.amount, i.original_amount,
                       i.discount_percentage, i.adjustment_amount, i.adjustment_reason, i.status, i.due_date, i.issue_date, i.prorated_from,
                       p.receipt_number, p.payment_method, p.paid_at, p.collected_by_name,
                       lp.id AS proof_payment_id, lp.status AS proof_status, lp.proof_url, lp.transaction_id AS proof_txn,
                       lp.submitted_at AS proof_submitted_at, lp.notes AS proof_note
                FROM invoices i
                LEFT JOIN LATERAL (
                    SELECT receipt_number, payment_method, paid_at, collected_by_name FROM invoice_payments
                    WHERE invoice_id = i.id AND status = 'approved' ORDER BY id DESC LIMIT 1
                ) p ON true
                -- The family's latest screenshot for this bill (waiting / rejected).
                LEFT JOIN LATERAL (
                    SELECT id, status, proof_url, transaction_id, submitted_at, notes FROM invoice_payments
                    WHERE invoice_id = i.id AND proof_url IS NOT NULL ORDER BY id DESC LIMIT 1
                ) lp ON true
                WHERE i.billing_period = $1
                ORDER BY i.id`, [period])).rows;
            const invByStudent = new Map();
            for (const r of invRows) {
                if (!invByStudent.has(r.student_id)) invByStudent.set(r.student_id, []);
                invByStudent.get(r.student_id).push(r);
            }

            // Every active student, plus anyone billed this period even if since
            // deactivated — so the rows always add up to the period's totals.
            const students = (await pool.query(`
                SELECT u.id, u.name, u.display_name, u.user_id, u.contact_number, u.status, u.is_deleted,
                       u.parent_id, p.name AS parent_name
                FROM users u LEFT JOIN users p ON p.id = u.parent_id
                WHERE (LOWER(TRIM(u.role)) = 'student' AND u.is_deleted = false
                       AND (u.status IS NULL OR LOWER(u.status) = 'active'))
                   OR u.id = ANY($1)
                ORDER BY COALESCE(u.display_name, u.name)`, [[...invByStudent.keys()]])).rows;

            const gradesByStudent = new Map();
            for (const g of (await pool.query(`
                SELECT scg.student_id, scg.course_id, c.name AS course_name, g.name AS grade_name, ${STUDENT_FEE_SQL} AS monthly_fee, ${STUDENT_CURRENCY_SQL} AS currency
                FROM student_course_grades scg LEFT JOIN users su ON su.id = scg.student_id
                JOIN grades g ON g.id = scg.grade_id AND g.is_active = true
                LEFT JOIN courses c ON c.id = scg.course_id`)).rows) {
                if (!gradesByStudent.has(g.student_id)) gradesByStudent.set(g.student_id, []);
                gradesByStudent.get(g.student_id).push(g);
            }
            const batchesByStudent = new Map();
            for (const b of (await pool.query('SELECT id, batch_name, course_id, student_ids FROM batches')).rows) {
                for (const sid of (Array.isArray(b.student_ids) ? b.student_ids : [])) {
                    if (!batchesByStudent.has(sid)) batchesByStudent.set(sid, []);
                    batchesByStudent.get(sid).push({ id: b.id, name: b.batch_name, course_id: b.course_id });
                }
            }

            const rows = [];
            for (const s of students) {
                const inv = invByStudent.get(s.id) || [];
                const grades = gradesByStudent.get(s.id) || [];
                const batches = batchesByStudent.get(s.id) || [];
                if (courseId && !inv.some(i => i.course_id === courseId) && !grades.some(g => g.course_id === courseId)) continue;
                if (batchId && !inv.some(i => i.batch_id === batchId) && !batches.some(b => b.id === batchId)) continue;
                if (q) {
                    const hay = `${s.display_name || s.name} ${s.user_id || ''} ${s.parent_name || ''}`.toLowerCase();
                    const phone = String(s.contact_number || '').replace(/\D/g, '');
                    if (!hay.includes(q) && !(qDigits.length >= 4 && phone.includes(qDigits))) continue;
                }
                const isPaid = (i) => String(i.status).toLowerCase() === 'paid';
                // On leave: waived by the office, nothing to collect.
                const isWaived = (i) => String(i.status).toLowerCase() === 'waived';
                const isSettled = (i) => isPaid(i) || isWaived(i);
                const isOverdue = (i) => !isSettled(i) && i.due_date && billDateStr(i.due_date) < todayStr;
                const billed = inv.reduce((t, i) => t + Number(i.amount || 0), 0);
                const paid = inv.filter(isPaid).reduce((t, i) => t + Number(i.amount || 0), 0);
                let status;
                if (inv.length === 0) status = grades.length ? 'no_bill' : 'not_set_up';
                else if (inv.every(isSettled)) status = inv.some(isPaid) ? 'paid' : 'waived';
                else if (inv.some(isOverdue)) status = 'overdue';
                else if (inv.some(isPaid)) status = 'partly_paid';
                else status = 'pending';
                const unpaidDue = inv.filter(i => !isSettled(i)).map(i => billDateStr(i.due_date)).filter(Boolean).sort();
                rows.push({
                    student_id: s.id,
                    name: s.display_name || s.name,
                    user_id: s.user_id,
                    phone: s.contact_number,
                    parent_name: s.parent_name,
                    inactive: s.is_deleted || (s.status && String(s.status).toLowerCase() !== 'active'),
                    grades: grades.map(g => ({ course_id: g.course_id, course_name: g.course_name, grade_name: g.grade_name, monthly_fee: Number(g.monthly_fee || 0) })),
                    batch_names: batches.map(b => b.name),
                    status,
                    billed, paid, due: billed - paid,
                    due_date: unpaidDue[0] || null,
                    bills: inv.map(i => ({
                        id: i.id,
                        course_id: i.course_id != null ? Number(i.course_id) : null,
                        course_name: i.course_name,
                        amount: Number(i.amount || 0),
                        original_amount: i.original_amount != null ? Number(i.original_amount) : null,
                        discount_percentage: i.discount_percentage != null ? Number(i.discount_percentage) : null,
                        adjustment_amount: i.adjustment_amount != null ? Number(i.adjustment_amount) : null,
                        adjustment_reason: i.adjustment_reason || null,
                        status: isPaid(i) ? 'paid' : isWaived(i) ? 'waived' : (isOverdue(i) ? 'overdue' : 'pending'),
                        due_date: billDateStr(i.due_date),
                        prorated_from: billDateStr(i.prorated_from),
                        receipt_number: i.receipt_number || null,
                        payment_method: i.payment_method || null,
                        paid_at: i.paid_at || null,
                        collected_by_name: i.collected_by_name || null,
                        proof_status: !isPaid(i) && i.proof_status ? i.proof_status : null,
                        proof_payment_id: i.proof_payment_id || null,
                        proof_url: i.proof_url || null,
                        proof_txn: i.proof_txn || null,
                        proof_submitted_at: i.proof_submitted_at || null,
                        proof_note: i.proof_note || null,
                    })),
                    // A screenshot is waiting for the academy to check it.
                    screenshot: inv.some(i => !isPaid(i) && i.proof_status === 'submitted'),
                });
            }
            const count = (st) => rows.filter(r => r.status === st).length;
            // Collected, split by how it was paid (cash at the office, UPI
            // screenshot, online card/UPI) so the office can tally the cash box.
            const byMethod = {};
            for (const r of rows) for (const b of r.bills) {
                if (b.status !== 'paid') continue;
                const m = String(b.payment_method || 'other').toLowerCase();
                const key = m === 'cash' ? 'cash' : m === 'razorpay' || m === 'online' ? 'online' : m.includes('upi') || m.includes('screenshot') || m.includes('proof') ? 'upi' : 'other';
                byMethod[key] = (byMethod[key] || 0) + Number(b.amount || 0);
            }
            const summary = {
                students: rows.length,
                billed: rows.reduce((t, r) => t + r.billed, 0),
                collected: rows.reduce((t, r) => t + r.paid, 0),
                collected_by_method: byMethod,
                outstanding: rows.reduce((t, r) => t + r.due, 0),
                counts: {
                    paid: count('paid'), pending: count('pending'), overdue: count('overdue'),
                    partly_paid: count('partly_paid'), waived: count('waived'), no_bill: count('no_bill'), not_set_up: count('not_set_up'),
                    screenshot: rows.filter(r => r.screenshot).length,
                },
            };
            const filtered = !statusFilter ? rows
                : statusFilter === 'screenshot' ? rows.filter(r => r.screenshot)
                : rows.filter(r => r.status === statusFilter);
            res.json({ period, today: todayStr, summary, rows: filtered, arrears: await feeArrears() });
        } catch (error) {
            console.error('Error building fees roster:', error);
            res.status(500).json({ message: 'Server error loading fees.' });
        }
    });

    // Everything a family still owes (any month) — what "Collect cash" shows, so
    // one handover can settle several children / months at once.
    // ------------------------------------------------------------------
    // Extra bills (fee_charges). See the table comment in the migrations.
    // ------------------------------------------------------------------
    const CHARGE_CATEGORIES = ['Costume', 'Grade exam fee', 'Event', 'Book materials', 'Uniform', 'Other'];

    /** Active students an audience covers: all, course, batch, grade or students. */
    const audienceStudentIds = async (aud) => {
        const type = String(aud && aud.type || 'all');
        const ids = (Array.isArray(aud && aud.ids) ? aud.ids : []).map(Number).filter(Number.isInteger);
        const active = `LOWER(TRIM(u.role)) = 'student' AND u.is_deleted = false AND (u.status IS NULL OR LOWER(u.status) = 'active')`;
        let rows;
        if (type === 'all') {
            rows = (await pool.query(`SELECT u.id FROM users u WHERE ${active}`)).rows;
        } else if (!ids.length) {
            rows = [];
        } else if (type === 'course') {
            // A grade in the course, or the course on the student's list.
            rows = (await pool.query(
                `SELECT DISTINCT u.id FROM users u
                  WHERE ${active} AND (
                        EXISTS (SELECT 1 FROM student_course_grades g WHERE g.student_id = u.id AND g.course_id = ANY($1::int[]))
                     OR EXISTS (SELECT 1 FROM courses c WHERE c.id = ANY($1::int[]) AND u.courses ILIKE '%' || c.name || '%'))`,
                [ids])).rows;
        } else if (type === 'batch') {
            rows = (await pool.query(
                `SELECT DISTINCT u.id FROM users u
                   JOIN batches b ON u.id = ANY(b.student_ids) AND b.id = ANY($1::int[])
                  WHERE ${active}`, [ids])).rows;
        } else if (type === 'grade') {
            rows = (await pool.query(
                `SELECT DISTINCT u.id FROM users u
                   JOIN student_course_grades g ON g.student_id = u.id AND g.grade_id = ANY($1::int[])
                  WHERE ${active}`, [ids])).rows;
        } else if (type === 'students') {
            rows = (await pool.query(`SELECT u.id FROM users u WHERE ${active} AND u.id = ANY($1::int[])`, [ids])).rows;
        } else {
            rows = [];
        }
        return [...new Set(rows.map(r => r.id))];
    };

    /** "All students" / "Course: Bharatham" / "3 students" — for lists. */
    const describeAudience = async (aud) => {
        const type = String(aud && aud.type || 'all');
        const ids = (Array.isArray(aud && aud.ids) ? aud.ids : []).map(Number);
        if (type === 'all') return 'All students';
        const q = {
            course: ['SELECT name FROM courses WHERE id = ANY($1::int[]) ORDER BY name', 'Course'],
            batch: ['SELECT batch_name AS name FROM batches WHERE id = ANY($1::int[]) ORDER BY batch_name', 'Batch'],
            grade: [`SELECT c.name || ' · ' || g.name AS name FROM grades g LEFT JOIN courses c ON c.id = g.course_id WHERE g.id = ANY($1::int[]) ORDER BY 1`, 'Grade'],
            students: ['SELECT name FROM users WHERE id = ANY($1::int[]) ORDER BY name', 'Students'],
        }[type];
        if (!q) return type;
        const names = (await pool.query(q[0], [ids])).rows.map(r => r.name);
        if (type === 'students' && names.length > 3) return `${names.length} students`;
        return `${q[1]}: ${names.join(', ') || '—'}`;
    };

    const chargeView = async (c) => {
        const stats = (await pool.query(
            `SELECT COUNT(*)::int AS bills,
                    COUNT(*) FILTER (WHERE LOWER(status) = 'paid')::int AS paid,
                    COALESCE(SUM(amount) FILTER (WHERE LOWER(status) = 'paid'), 0) AS paid_amount,
                    COALESCE(SUM(amount) FILTER (WHERE LOWER(status) <> 'paid'), 0) AS due_amount
               FROM invoices WHERE charge_id = $1`, [c.id])).rows[0];
        return {
            ...c,
            amount: Number(c.amount),
            options: Array.isArray(c.options) ? c.options : [],
            audience_label: await describeAudience(c.audience),
            bills: stats.bills, paid: stats.paid,
            paid_amount: Number(stats.paid_amount), due_amount: Number(stats.due_amount),
        };
    };

    // Tell each family once about new bills (follows the "fees ready" setting).
    const notifyNewBills = async (studentIds, title, amountFor) => {
        const byContact = new Map();
        for (const sid of studentIds) {
            const c = await resolveFeeContact(sid);
            if (!c) continue;
            if (!byContact.has(c.userId)) byContact.set(c.userId, { c, total: 0 });
            byContact.get(c.userId).total += amountFor(sid);
        }
        for (const { c, total } of byContact.values()) {
            createNotificationForUser(c.userId, 'New invoice', `${title}: ${inr(total)} to pay in the app.`, 'Info', 'fees.invoice_ready');
            if (c.email) sendEmailBackground(c.email, c.emailName, `New bill - ${title}`,
                `A new bill has been added for your family.\n\n${title}: ${inr(total)}\n\nYou can pay it in the Nadanaloga app under Fees.`, 'fees.invoice_ready');
        }
    };

    app.get('/api/fee-charges', ensureAdmin, async (req, res) => {
        try {
            const rows = (await pool.query('SELECT * FROM fee_charges ORDER BY created_at DESC, id DESC')).rows;
            res.json({ categories: CHARGE_CATEGORIES, charges: await Promise.all(rows.map(chargeView)) });
        } catch (error) {
            console.error('Error listing extra bills:', error);
            res.status(500).json({ message: 'Server error listing extra bills.' });
        }
    });

    // Create an extra bill. mode 'assigned' bills every student in the audience
    // now; 'orderable' offers it (e.g. a uniform in sizes) for families to order.
    app.post('/api/fee-charges', ensureAdmin, async (req, res) => {
        try {
            const b = req.body || {};
            const title = String(b.title || '').trim();
            const amount = Number(b.amount);
            const mode = b.mode === 'orderable' ? 'orderable' : 'assigned';
            const category = CHARGE_CATEGORIES.includes(b.category) ? b.category : 'Other';
            const audience = { type: String(b.audience && b.audience.type || 'all'), ids: (b.audience && Array.isArray(b.audience.ids) ? b.audience.ids : []).map(Number).filter(Number.isInteger) };
            const options = (Array.isArray(b.options) ? b.options : [])
                .map(o => ({ label: String(o.label || '').trim(), amount: o.amount === '' || o.amount == null ? null : Number(o.amount) }))
                .filter(o => o.label);
            if (!title) return res.status(400).json({ message: 'Give the bill a title.' });
            if (!(amount > 0)) return res.status(400).json({ message: 'The amount must be more than zero.' });
            if (!['all', 'course', 'batch', 'grade', 'students'].includes(audience.type)) return res.status(400).json({ message: 'Choose who the bill is for.' });
            if (audience.type !== 'all' && audience.ids.length === 0) return res.status(400).json({ message: 'Pick at least one course, batch, grade or student.' });
            const studentIds = await audienceStudentIds(audience);
            if (studentIds.length === 0) return res.status(400).json({ message: 'No active students match that choice.' });

            const client = await pool.connect();
            let charge;
            try {
                await client.query('BEGIN');
                charge = (await client.query(
                    `INSERT INTO fee_charges (title, category, description, amount, due_date, mode, audience, options, created_by, created_by_name)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
                    [title, category, b.description || null, amount, b.due_date || null, mode,
                     JSON.stringify(audience), JSON.stringify(options), req.session.user.id, req.session.user.name])).rows[0];
                if (mode === 'assigned') {
                    for (const sid of studentIds) {
                        await client.query(
                            `INSERT INTO invoices (student_id, course_name, amount, original_amount, currency, issue_date, due_date, billing_period, status, charge_id)
                             VALUES ($1, $2, $3, $3, 'INR', (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $4, $5, 'pending', $6)`,
                            [sid, title, amount, b.due_date || null, category, charge.id]);
                    }
                }
                await client.query('COMMIT');
            } catch (e) {
                await client.query('ROLLBACK').catch(() => {});
                throw e;
            } finally {
                client.release();
            }
            res.status(201).json({ charge: await chargeView(charge), students: studentIds.length });
            if (mode === 'assigned') notifyNewBills(studentIds, title, () => amount).catch(e => console.error('[Charges] notify failed:', e.message));
        } catch (error) {
            console.error('Error creating extra bill:', error);
            res.status(500).json({ message: 'Server error creating the bill.' });
        }
    });

    // One extra bill: who it is for and who has paid / ordered.
    app.get('/api/fee-charges/:id', ensureAdmin, async (req, res) => {
        try {
            const c = (await pool.query('SELECT * FROM fee_charges WHERE id = $1', [req.params.id])).rows[0];
            if (!c) return res.status(404).json({ message: 'Bill not found.' });
            const bills = (await pool.query(
                `SELECT i.id, i.student_id, i.amount, LOWER(i.status) AS status, i.due_date, i.charge_option, i.quantity, i.created_at,
                        u.name AS student_name, u.user_id, u.contact_number AS phone, p.name AS parent_name,
                        lp.receipt_number, lp.payment_method, lp.paid_at
                   FROM invoices i
                   JOIN users u ON u.id = i.student_id
                   LEFT JOIN users p ON p.id = u.parent_id
                   LEFT JOIN LATERAL (SELECT receipt_number, payment_method, paid_at FROM invoice_payments
                                       WHERE invoice_id = i.id AND status = 'approved' ORDER BY id DESC LIMIT 1) lp ON true
                  WHERE i.charge_id = $1
                  ORDER BY (LOWER(i.status) = 'paid'), u.name`, [c.id])).rows;
            res.json({ charge: await chargeView(c), bills: bills.map(x => ({ ...x, amount: Number(x.amount) })) });
        } catch (error) {
            console.error('Error loading extra bill:', error);
            res.status(500).json({ message: 'Server error loading the bill.' });
        }
    });

    // Close an extra bill: no more orders, and every UNPAID bill from it is
    // withdrawn. Paid ones (and their receipts) stay.
    app.post('/api/fee-charges/:id/close', ensureSuperAdmin, async (req, res) => {
        try {
            const c = (await pool.query(`UPDATE fee_charges SET status = 'closed', updated_at = NOW() WHERE id = $1 RETURNING *`, [req.params.id])).rows[0];
            if (!c) return res.status(404).json({ message: 'Bill not found.' });
            const removed = await pool.query(
                `DELETE FROM invoices i WHERE i.charge_id = $1 AND LOWER(i.status) <> 'paid'
                   AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status = 'approved')`, [c.id]);
            res.json({ charge: await chargeView(c), withdrawn: removed.rowCount });
        } catch (error) {
            console.error('Error closing extra bill:', error);
            res.status(500).json({ message: 'Server error closing the bill.' });
        }
    });

    // Family: items it can order (uniforms, books…), per student in the household.
    app.get('/api/fee-charges-orderable', ensureAuthenticated, async (req, res) => {
        try {
            const { studentIds, nameById } = await householdFor(req);
            const charges = (await pool.query(`SELECT * FROM fee_charges WHERE mode = 'orderable' AND status = 'open' ORDER BY created_at DESC`)).rows;
            const out = [];
            for (const c of charges) {
                const eligible = new Set(await audienceStudentIds(c.audience));
                const students = studentIds.filter(sid => eligible.has(Number(sid)));
                if (!students.length) continue;
                const orders = (await pool.query(
                    `SELECT id, student_id, charge_option, quantity, amount, LOWER(status) AS status FROM invoices
                      WHERE charge_id = $1 AND student_id = ANY($2::int[]) ORDER BY id`, [c.id, students])).rows;
                out.push({
                    id: c.id, title: c.title, category: c.category, description: c.description,
                    amount: Number(c.amount), due_date: c.due_date, options: Array.isArray(c.options) ? c.options : [],
                    students: students.map(sid => ({ id: sid, name: nameById[sid] || 'Student' })),
                    orders: orders.map(o => ({ ...o, amount: Number(o.amount), student_name: nameById[o.student_id] || '' })),
                });
            }
            res.json(out);
        } catch (error) {
            console.error('Error listing orderable items:', error);
            res.status(500).json({ message: 'Server error listing items.' });
        }
    });

    // Family orders an item for one of its students: creates that student's bill.
    app.post('/api/fee-charges/:id/order', ensureAuthenticated, async (req, res) => {
        try {
            const c = (await pool.query(`SELECT * FROM fee_charges WHERE id = $1`, [req.params.id])).rows[0];
            if (!c || c.mode !== 'orderable' || c.status !== 'open') return res.status(404).json({ message: 'This item is not available to order.' });
            const sid = Number(req.body && req.body.student_id);
            const { studentIds } = await householdFor(req);
            const isAdmin = String(req.session.user.role || '').toLowerCase() === 'admin';
            if (!isAdmin && !studentIds.map(Number).includes(sid)) return res.status(403).json({ message: 'You can only order for your own family.' });
            if (!(await audienceStudentIds(c.audience)).includes(sid)) return res.status(400).json({ message: 'This item is not offered for that student.' });
            const options = Array.isArray(c.options) ? c.options : [];
            let option = null;
            if (options.length) {
                option = options.find(o => o.label === String(req.body.option || ''));
                if (!option) return res.status(400).json({ message: 'Choose a size / option.' });
            }
            const qty = Math.max(1, Math.min(20, parseInt(req.body.quantity, 10) || 1));
            const unit = option && option.amount != null && Number(option.amount) > 0 ? Number(option.amount) : Number(c.amount);
            const total = unit * qty;
            const label = `${c.title}${option ? ` — ${option.label}` : ''}${qty > 1 ? ` × ${qty}` : ''}`;
            const inv = (await pool.query(
                `INSERT INTO invoices (student_id, course_name, amount, original_amount, currency, issue_date, due_date, billing_period, status, charge_id, charge_option, quantity)
                 VALUES ($1, $2, $3, $3, 'INR', (NOW() AT TIME ZONE 'Asia/Kolkata')::date, $4, $5, 'pending', $6, $7, $8) RETURNING *`,
                [sid, label, total, c.due_date, c.category, c.id, option ? option.label : null, qty])).rows[0];
            res.status(201).json({ ...inv, amount: Number(inv.amount) });
            (async () => {
                const admins = await getActiveAdmins();
                const who = (await pool.query('SELECT name FROM users WHERE id = $1', [sid])).rows[0];
                for (const a of admins) {
                    createNotificationForUser(a.id, 'New order', `${who ? who.name : 'A student'} ordered ${label} (${inr(total)}).`, 'Info', 'admin');
                }
            })().catch(e => console.error('[Charges] order notify failed:', e.message));
        } catch (error) {
            console.error('Error ordering item:', error);
            res.status(500).json({ message: 'Server error placing the order.' });
        }
    });

    app.get('/api/fees/family-due', ensureAdmin, async (req, res) => {
        try {
            const studentId = Number(req.query.student_id);
            if (!Number.isInteger(studentId)) return res.status(400).json({ message: 'student_id is required.' });
            const s = (await pool.query('SELECT * FROM users WHERE id = $1', [studentId])).rows[0];
            if (!s) return res.status(404).json({ message: 'Student not found.' });
            let base = s;
            if (s.parent_id) {
                const p = (await pool.query('SELECT * FROM users WHERE id = $1 AND is_deleted = false', [s.parent_id])).rows[0];
                if (p) base = p;
            }
            const profiles = await buildProfilesForUser(base);
            const ids = [...new Set([studentId, ...profiles.filter(p => p.role === 'Student').map(p => p.id)])];
            const names = await studentNames(ids);
            const todayStr = toDateStr(new Date());
            const bills = (await pool.query(
                `SELECT id, student_id, course_name, billing_period, amount, due_date, issue_date, prorated_from
                 FROM invoices WHERE student_id = ANY($1) AND LOWER(status) <> 'paid'
                 ORDER BY issue_date NULLS LAST, student_id, id`, [ids]
            )).rows.map(b => ({
                id: b.id,
                student_id: b.student_id,
                student_name: names.get(b.student_id) || 'Student',
                course_name: b.course_name,
                billing_period: b.billing_period,
                amount: Number(b.amount || 0),
                due_date: billDateStr(b.due_date),
                prorated_from: billDateStr(b.prorated_from),
                overdue: !!(b.due_date && billDateStr(b.due_date) < todayStr),
            }));
            const contact = await resolveFeeContact(studentId);
            res.json({
                student_id: studentId,
                bills,
                total: bills.reduce((t, b) => t + b.amount, 0),
                notify: contact ? { name: contact.emailName || contact.name, email: contact.email } : null,
            });
        } catch (error) {
            console.error('Error loading family dues:', error);
            res.status(500).json({ message: 'Server error loading dues.' });
        }
    });

    // Cash at the office. FULL payment only: the client sends which bills, never
    // an amount — each bill is settled for exactly its amount.
    // A UPI payment the parent sent to the academy outside the app (e.g. the
    // screenshot arrived on WhatsApp): the admin attaches the screenshot and
    // marks the chosen bills paid in one step — same ledger and receipt as
    // cash. The screenshot is optional but kept on the receipt when given.
    app.post('/api/fees/record-upi', ensureAdmin, uploadPaymentProof.single('proof'), async (req, res) => {
        try {
            const ids = String(req.body.invoice_ids || '').split(',').map(Number).filter(Number.isInteger);
            const utr = String(req.body.transaction_id || '').trim() || null;
            const receipt = await recordPayments({
                invoiceIds: ids,
                method: 'UPI',
                transactionId: utr,
                collectedBy: { id: req.session.user.id, name: req.session.user.name },
                notes: 'Recorded by the academy (screenshot received outside the app)',
            });
            if (req.file) {
                await pool.query(
                    `UPDATE invoice_payments SET proof_url = $1, payment_date = COALESCE($2::date, payment_date)
                      WHERE receipt_number = $3 AND status = 'approved'`,
                    [`/uploads/payments/${req.file.filename}`, req.body.payment_date || null, receipt.receiptNumber]);
            }
            res.json({
                receipt_number: receipt.receiptNumber,
                total: receipt.total,
                paid_at: receipt.paidAt,
                collected_by_name: receipt.collectedByName,
                lines: receipt.lines.map(l => ({
                    invoice_id: l.invoiceId, student_name: l.studentName, course_name: l.courseName,
                    billing_period: l.billingPeriod, amount: l.amount,
                })),
            });
        } catch (error) {
            sendLedgerError(res, error, 'Could not record the UPI payment.');
        }
    });

    app.post('/api/fees/collect-cash', ensureAdmin, async (req, res) => {
        try {
            const receipt = await recordPayments({
                invoiceIds: Array.isArray(req.body.invoice_ids) ? req.body.invoice_ids : [],
                method: 'Cash',
                collectedBy: { id: req.session.user.id, name: req.session.user.name },
            });
            res.json({
                receipt_number: receipt.receiptNumber,
                total: receipt.total,
                paid_at: receipt.paidAt,
                collected_by_name: receipt.collectedByName,
                lines: receipt.lines.map(l => ({
                    invoice_id: l.invoiceId, student_name: l.studentName, course_name: l.courseName,
                    billing_period: l.billingPeriod, amount: l.amount,
                })),
            });
        } catch (error) {
            sendLedgerError(res, error, 'Could not record the cash payment.');
        }
    });

    // A receipt — admins see any; a family sees receipts for its own students.
    app.get('/api/fees/receipts/:receipt', ensureAuthenticated, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT ip.*, i.course_name, i.billing_period, u.name AS student_name, u.display_name
                 FROM invoice_payments ip
                 JOIN invoices i ON i.id = ip.invoice_id
                 LEFT JOIN users u ON u.id = ip.student_id
                 WHERE ip.receipt_number = $1 ORDER BY ip.id`, [req.params.receipt]
            )).rows;
            if (rows.length === 0) return res.status(404).json({ message: 'Receipt not found.' });
            const me = req.session.user;
            const isAdmin = String(me.role || '').toLowerCase() === 'admin' || me.is_super_admin === true;
            if (!isAdmin) {
                const { studentIds } = await householdFor(req);
                const mine = new Set(studentIds.map(Number));
                if (!rows.every(r => mine.has(Number(r.student_id)))) {
                    return res.status(403).json({ message: 'Forbidden.' });
                }
            }
            const first = rows[0];
            res.json({
                receipt_number: first.receipt_number,
                status: rows.some(r => r.status === 'approved') ? 'paid' : first.status,
                method: first.payment_method,
                method_label: methodLabel(first.payment_method, first.collected_by_name),
                transaction_id: first.transaction_id,
                // The payment screenshot, when the bill was paid by UPI with one.
                proof_url: (rows.find(r => r.proof_url) || {}).proof_url || null,
                paid_at: first.paid_at || first.approved_at,
                collected_by_name: first.collected_by_name,
                reversed_at: first.reversed_at,
                reversed_by_name: first.reversed_by_name,
                reversal_reason: first.reversal_reason,
                lines: rows.map(r => ({
                    invoice_id: r.invoice_id, student_name: r.display_name || r.student_name || 'Student',
                    course_name: r.course_name, billing_period: r.billing_period, amount: Number(r.amount || 0),
                })),
                total: rows.reduce((t, r) => t + Number(r.amount || 0), 0),
            });
        } catch (error) {
            console.error('Error loading receipt:', error);
            res.status(500).json({ message: 'Server error loading receipt.' });
        }
    });

    // Reverse a receipt (admin, reason required). Bills return to pending and the
    // family is told; nothing is deleted.
    app.post('/api/fees/receipts/:receipt/reverse', ensureSuperAdmin, async (req, res) => {
        try {
            const r = await reverseReceipt({
                receiptNumber: req.params.receipt,
                reason: req.body.reason,
                reversedBy: { id: req.session.user.id, name: req.session.user.name },
            });
            res.json({ receipt_number: r.receiptNumber, total: r.total, reason: r.reason, reversed_at: r.reversedAt });
        } catch (error) {
            sendLedgerError(res, error, 'Could not reverse the receipt.');
        }
    });

    app.post('/api/set-password', ensureAuthenticated, async (req, res) => {
        try {
            const { new_password } = req.body;
            const userId = req.session.user && req.session.user.id;
            if (!userId) return res.status(401).json({ message: 'Not signed in.' });
            if (!new_password || String(new_password).length < 6) {
                return res.status(400).json({ message: 'Password must be at least 6 characters.' });
            }
            const hashed = await bcrypt.hash(new_password, 10);
            await pool.query('UPDATE users SET password = $1, must_change_password = false, updated_at = NOW() WHERE id = $2', [hashed, userId]);
            if (req.session.user) req.session.user.must_change_password = false;
            res.json({ success: true, message: 'Password set. You are all set!' });
        } catch (error) {
            console.error('Error setting password:', error);
            res.status(500).json({ message: 'Server error setting password.' });
        }
    });

    // Promote user to Admin (Super Admin only)
    app.put('/api/users/:id/make-admin', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'UPDATE users SET role = $1, updated_at = NOW() WHERE id = $2 AND is_deleted = false RETURNING *',
                ['Admin', id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json(parseUserData(result.rows[0]));
        } catch (error) {
            console.error('Error promoting user to admin:', error);
            res.status(500).json({ message: 'Server error promoting user.' });
        }
    });

    // Demote Admin back to Student (Super Admin only, blocks self-demotion)
    app.put('/api/users/:id/remove-admin', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            if (parseInt(id) === req.session.user.id) {
                return res.status(400).json({ message: 'You cannot demote yourself.' });
            }
            const result = await pool.query(
                'UPDATE users SET role = $1, is_super_admin = false, updated_at = NOW() WHERE id = $2 AND is_deleted = false RETURNING *',
                ['Student', id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }
            res.json(parseUserData(result.rows[0]));
        } catch (error) {
            console.error('Error demoting admin:', error);
            res.status(500).json({ message: 'Server error demoting admin.' });
        }
    });

    // Get admin stats (aggregated counts)
    app.get('/api/stats/admin', ensureAdmin, async (req, res) => {
        try {
            const [usersResult, batchesResult, coursesResult, locationsResult, invoicesResult, demosResult] = await Promise.all([
                pool.query(`SELECT role, COUNT(*) as count FROM users WHERE is_deleted = false GROUP BY role`),
                pool.query(`SELECT COUNT(*) as count FROM batches`),
                pool.query(`SELECT COUNT(*) as count FROM courses`),
                pool.query(`SELECT COUNT(*) as count FROM locations WHERE is_active = true`),
                pool.query(`SELECT COUNT(*) as count FROM invoices WHERE status = 'pending'`),
                pool.query(`SELECT COUNT(*) as count FROM demo_bookings WHERE status = 'pending'`),
            ]);

            const roleCounts = {};
            usersResult.rows.forEach(r => { roleCounts[r.role] = parseInt(r.count); });

            res.json({
                students: roleCounts['Student'] || 0,
                teachers: roleCounts['Teacher'] || 0,
                admins: roleCounts['Admin'] || 0,
                batches: parseInt(batchesResult.rows[0]?.count || 0),
                courses: parseInt(coursesResult.rows[0]?.count || 0),
                locations: parseInt(locationsResult.rows[0]?.count || 0),
                pendingInvoices: parseInt(invoicesResult.rows[0]?.count || 0),
                pendingDemos: parseInt(demosResult.rows[0]?.count || 0),
            });
        } catch (error) {
            console.error('Error fetching admin stats:', error);
            res.status(500).json({ message: 'Server error fetching stats.' });
        }
    });

    // Database Migration Endpoint (Admin only) - Run parent-student schema migration
    app.post('/api/admin/migrate-parent-student', ensureAdmin, async (req, res) => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            console.log('[Migration] Starting parent-student schema migration...');

            // Check if columns already exist
            const checkColumns = await client.query(`
                SELECT column_name
                FROM information_schema.columns
                WHERE table_name = 'users'
                AND column_name IN ('parent_id', 'display_name', 'is_primary')
            `);

            if (checkColumns.rows.length === 3) {
                console.log('[Migration] Columns already exist, skipping migration');
                await client.query('COMMIT');
                return res.json({
                    success: true,
                    message: 'Migration already applied',
                    columnsAdded: []
                });
            }

            const addedColumns = [];

            // Add parent_id column
            if (!checkColumns.rows.find(r => r.column_name === 'parent_id')) {
                await client.query('ALTER TABLE users ADD COLUMN parent_id UUID REFERENCES users(id) ON DELETE SET NULL');
                addedColumns.push('parent_id');
                console.log('[Migration] Added parent_id column');
            }

            // Add is_primary column
            if (!checkColumns.rows.find(r => r.column_name === 'is_primary')) {
                await client.query('ALTER TABLE users ADD COLUMN is_primary BOOLEAN DEFAULT true');
                addedColumns.push('is_primary');
                console.log('[Migration] Added is_primary column');
            }

            // Add display_name column
            if (!checkColumns.rows.find(r => r.column_name === 'display_name')) {
                await client.query('ALTER TABLE users ADD COLUMN display_name TEXT');
                addedColumns.push('display_name');
                console.log('[Migration] Added display_name column');
            }

            // Create index for parent_id
            await client.query('CREATE INDEX IF NOT EXISTS idx_users_parent_id ON users(parent_id)');
            console.log('[Migration] Created index on parent_id');

            // Set display_name = name for existing users
            await client.query("UPDATE users SET display_name = name WHERE display_name IS NULL AND is_deleted = false");
            console.log('[Migration] Set display_name for existing users');

            // Add student_id to notifications table
            const checkNotifColumns = await client.query(`
                SELECT column_name
                FROM information_schema.columns
                WHERE table_name = 'notifications'
                AND column_name = 'student_id'
            `);

            if (checkNotifColumns.rows.length === 0) {
                await client.query('ALTER TABLE notifications ADD COLUMN student_id UUID REFERENCES users(id) ON DELETE CASCADE');
                await client.query('CREATE INDEX IF NOT EXISTS idx_notifications_student_id ON notifications(student_id)');
                addedColumns.push('notifications.student_id');
                console.log('[Migration] Added student_id to notifications');
            }

            await client.query('COMMIT');

            console.log('[Migration] Parent-student schema migration completed successfully');

            res.json({
                success: true,
                message: 'Parent-student schema migration completed',
                columnsAdded: addedColumns
            });

        } catch (error) {
            await client.query('ROLLBACK');
            console.error('[Migration] Error:', error);
            res.status(500).json({
                success: false,
                message: 'Migration failed',
                error: error.message
            });
        } finally {
            client.release();
        }
    });

    // Get users by IDs
    app.post('/api/users/by-ids', ensureAdmin, async (req, res) => {
        try {
            const { ids } = req.body;
            if (!ids || !Array.isArray(ids) || ids.length === 0) {
                return res.json([]);
            }
            const result = await pool.query(
                'SELECT * FROM users WHERE id = ANY($1) AND is_deleted = false',
                [ids]
            );
            res.json(result.rows.map(parseUserData));
        } catch (error) {
            console.error('Error fetching users by IDs:', error);
            res.status(500).json({ message: 'Server error fetching users.' });
        }
    });

    // --- Batch Management API Endpoints ---
    // Helper function to parse JSON fields in batch data
    const parseBatchData = (batch) => ({
        ...batch,
        monthly_fee: batch.monthly_fee != null ? Number(batch.monthly_fee) : null,
        // Tolerant: one row with a non-JSON schedule must not fail the whole list.
        schedule: (() => {
            if (typeof batch.schedule !== 'string') return batch.schedule || [];
            try { return JSON.parse(batch.schedule || '[]'); } catch { return []; }
        })()
    });

    app.get('/api/batches', async (req, res) => {
        try {
            // Names alongside the ids, so a family's Batches page can say who
            // teaches, which course and where without three more lookups.
            const result = await pool.query(
                `SELECT b.*, t.name AS teacher_name, c.name AS course_name, l.name AS location_name
                   FROM batches b
                   LEFT JOIN users t ON t.id = b.teacher_id
                   LEFT JOIN courses c ON c.id = b.course_id
                   LEFT JOIN locations l ON l.id = b.location_id
                  ORDER BY b.created_at DESC`);
            const batches = result.rows.map(parseBatchData);
            res.json(batches);
        } catch (error) {
            console.error('Error fetching batches:', error);
            res.status(500).json({ message: 'Server error fetching batches.' });
        }
    });

    app.get('/api/batches/:id', ensureAdmin, async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM batches WHERE id = $1', [req.params.id]);
            if (result.rows.length === 0) return res.status(404).json({ message: 'Batch not found' });
            res.json(parseBatchData(result.rows[0]));
        } catch (error) {
            console.error('Error fetching batch:', error);
            res.status(500).json({ message: 'Server error fetching batch.' });
        }
    });

    // After a batch's fee changes, re-price THIS month's bills of its students
    // for that course that nobody has paid or sent a screenshot for yet: the
    // batch fee (or, if it was cleared, the grade fee), the same pro-rata and
    // discount as when the bill was made. Paid / being-verified bills stay.
    const repriceBatchMonth = async (batch) => {
        if (!batch || !batch.course_id) return 0;
        const ids = (Array.isArray(batch.student_ids) ? batch.student_ids : []).map(Number).filter(Boolean);
        if (!ids.length) return 0;
        const now = new Date();
        const period = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const rows = (await pool.query(
            `SELECT i.id, i.amount, i.prorated_from, i.discount_percentage, g.monthly_fee AS grade_fee
               FROM invoices i
               LEFT JOIN student_course_grades scg ON scg.student_id = i.student_id AND scg.course_id = i.course_id
               LEFT JOIN grades g ON g.id = scg.grade_id
              WHERE i.billing_period = $1 AND i.course_id = $2 AND i.student_id = ANY($3::int[])
                AND COALESCE(i.currency, 'INR') = 'INR'
                AND LOWER(COALESCE(i.status, '')) NOT IN ('paid', 'waived') AND COALESCE(i.adjustment_amount, 0) = 0
                AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status IN ('approved', 'submitted'))`,
            [period, batch.course_id, ids])).rows;
        let changed = 0;
        for (const r of rows) {
            const monthly = Number(batch.monthly_fee) > 0 ? Number(batch.monthly_fee) : Number(r.grade_fee || 0);
            if (!(monthly > 0)) continue;
            let factor = 1;
            if (r.prorated_from) {
                const day = r.prorated_from instanceof Date
                    ? r.prorated_from.getDate() : Number(String(r.prorated_from).slice(8, 10));
                factor = (daysInMonth - day + 1) / daysInMonth;
            }
            const base = Math.round(monthly * factor);
            const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
            const off = pct > 0 ? Math.round((base * pct) / 100) : null;
            const final = base - (off || 0);
            if (final === Number(r.amount)) continue;
            await pool.query(
                `UPDATE invoices SET amount = $1, original_amount = $2, discount_amount = $3, batch_id = $4 WHERE id = $5`,
                [final, base, off, batch.id, r.id]);
            changed++;
        }
        if (changed) console.log(`[Batch fee] ${batch.batch_name}: re-priced ${changed} unpaid ${period} bill(s).`);
        return changed;
    };

    // After a student's joining date changes: earlier months' unpaid monthly
    // bills follow it too (a student first billed 3 days because the joining
    // date was missing, then dated to the 1st, owes the full month). Each bill
    // keeps its own grade's fee (the grade it was billed at) and its due date;
    // only the amount and pro-rata day change. Paid, part-paid, waived,
    // adjusted or screenshot-pending bills are left alone. No message is sent.
    const repriceStudentEarlierMonths = async (studentId) => {
        const now = new Date();
        const curFirst = new Date(now.getFullYear(), now.getMonth(), 1);
        const u = (await pool.query('SELECT date_of_joining FROM users WHERE id = $1', [studentId])).rows[0];
        if (!u) return 0;
        const joined = u.date_of_joining ? parseLocalDate(u.date_of_joining) : null;
        const rows = (await pool.query(
            `SELECT i.id, i.amount, i.original_amount, i.billing_period, i.discount_percentage, i.currency, i.prorated_from,
                    COALESCE((SELECT b.monthly_fee FROM batches b WHERE b.course_id = i.course_id AND i.student_id = ANY(b.student_ids)
                               AND b.monthly_fee > 0 ORDER BY b.id LIMIT 1), g.monthly_fee) AS inr_fee
               FROM invoices i LEFT JOIN grades g ON g.id = i.grade_id
              WHERE i.student_id = $1 AND i.charge_id IS NULL
                AND LOWER(COALESCE(i.status, '')) NOT IN ('paid', 'waived') AND COALESCE(i.adjustment_amount, 0) = 0
                AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status IN ('approved', 'submitted'))`,
            [studentId])).rows;
        let changed = 0;
        for (const r of rows) {
            const m = String(r.billing_period || '').match(/^([A-Za-z]+) (\d{4})$/);
            const mi = m ? MONTH_NAMES.findIndex(n => n.toLowerCase() === m[1].toLowerCase()) : -1;
            if (mi < 0) continue;
            const first = new Date(Number(m[2]), mi, 1);
            if (first >= curFirst) continue;                      // this month: repriceStudentMonth
            const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
            const last = new Date(first.getFullYear(), first.getMonth(), dim);
            if (joined && joined > last) continue;                // billed before the joining month: leave for the office
            const inr = String(r.currency || 'INR').toUpperCase() === 'INR';
            const round = (v) => inr ? Math.round(v) : Math.round(v * 100) / 100;
            const oldDay = r.prorated_from ? (r.prorated_from instanceof Date ? r.prorated_from.getDate() : Number(String(r.prorated_from).slice(8, 10))) : 1;
            const oldFactor = (dim - oldDay + 1) / dim;
            // Monthly fee: the bill's own grade (INR), else back from the bill itself.
            const monthly = inr && Number(r.inr_fee) > 0 ? Number(r.inr_fee)
                : (Number(r.original_amount || r.amount) / (oldFactor || 1));
            if (!(monthly > 0)) continue;
            const joinedThere = joined && joined >= first && joined.getDate() > 1;
            // Earlier months keep the part-month rule they were billed under;
            // full-month-for-everyone applies to bills from Dec 2026 on.
            const factor = joinedThere ? (dim - joined.getDate() + 1) / dim : 1;
            const proratedFrom = joinedThere ? toDateStr(joined) : null;
            const base = round(monthly * factor);
            const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
            const off = pct > 0 ? round((base * pct) / 100) : null;
            const final = round(base - (off || 0));
            const sameDay = (r.prorated_from ? toDateStr(parseLocalDate(r.prorated_from)) : null) === proratedFrom;
            if (final === Number(r.amount) && sameDay) continue;
            await pool.query('UPDATE invoices SET amount = $1, original_amount = $2, discount_amount = $3, prorated_from = $4 WHERE id = $5',
                [final, base, off, proratedFrom, r.id]);
            changed++;
            console.log(`[Joining date] student ${studentId}: ${r.billing_period} bill #${r.id} ${Number(r.amount)} -> ${final}`);
        }
        return changed;
    };

    // After a student's joining date changes: re-price this month's unpaid
    // monthly bills the way the generator would make them now — full month
    // from the 1st (due the 10th), or pro-rata from the new joining day (due a
    // week later). Paid or part-paid bills, and extra bills, are left alone.
    const repriceStudentMonth = async (studentId) => {
        const now = new Date();
        const period = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
        const monthFirst = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthTenth = new Date(now.getFullYear(), now.getMonth(), 10);
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const u = (await pool.query('SELECT date_of_joining FROM users WHERE id = $1', [studentId])).rows[0];
        if (!u) return 0;
        const joined = u.date_of_joining ? parseLocalDate(u.date_of_joining) : null;
        const joinedThisMonth = joined && joined.getFullYear() === now.getFullYear()
            && joined.getMonth() === now.getMonth() && joined.getDate() > 1;
        let terms;
        if (joinedThisMonth) {
            const weekAfter = new Date(joined.getFullYear(), joined.getMonth(), joined.getDate() + 7);
            // No part-month fees (Dec 2026): full month, only the dates follow the joining day.
            terms = { factor: 1, issueDate: toDateStr(joined),
                dueDate: toDateStr(weekAfter > monthTenth ? weekAfter : monthTenth), proratedFrom: null };
        } else {
            terms = { factor: 1, issueDate: toDateStr(monthFirst), dueDate: toDateStr(monthTenth), proratedFrom: null };
        }
        const rows = (await pool.query(
            `SELECT i.id, i.amount, i.discount_percentage, i.currency, ${STUDENT_FEE_SQL} AS monthly_fee
               FROM invoices i
               JOIN student_course_grades scg ON scg.student_id = i.student_id AND scg.course_id = i.course_id
               LEFT JOIN grades g ON g.id = scg.grade_id
               LEFT JOIN users su ON su.id = scg.student_id
              WHERE i.student_id = $1 AND i.billing_period = $2 AND i.charge_id IS NULL
                AND LOWER(COALESCE(i.status, '')) NOT IN ('paid', 'waived') AND COALESCE(i.adjustment_amount, 0) = 0
                AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status IN ('approved', 'submitted'))`,
            [studentId, period])).rows;
        let changed = 0;
        for (const r of rows) {
            const monthly = Number(r.monthly_fee || 0);
            if (!(monthly > 0)) continue;
            const round = (v) => String(r.currency || 'INR').toUpperCase() === 'INR' ? Math.round(v) : Math.round(v * 100) / 100;
            const base = round(monthly * terms.factor);
            const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
            const off = pct > 0 ? round((base * pct) / 100) : null;
            const final = round(base - (off || 0));
            await pool.query(
                `UPDATE invoices SET amount = $1, original_amount = $2, discount_amount = $3, issue_date = $4, due_date = $5, prorated_from = $6
                  WHERE id = $7`,
                [final, base, off, terms.issueDate, terms.dueDate, terms.proratedFrom, r.id]);
            if (final !== Number(r.amount)) changed++;
        }
        if (changed) console.log(`[Joining date] student ${studentId}: re-priced ${changed} unpaid ${period} bill(s).`);
        return changed;
    };

    // After a student's grade for a course changes: this month's unpaid bill
    // for that course takes the new grade's name and fee (keeping its pro-rata
    // days and discount). Paid, part-paid, waived or adjusted bills stay.
    const repriceCourseBillForGrade = async (studentId, courseId) => {
        const now = new Date();
        const period = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
        const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const rows = (await pool.query(
            `SELECT i.id, i.amount, i.prorated_from, i.discount_percentage, i.currency, scg.grade_id,
                    c.name AS course_name, g.name AS grade_name, ${STUDENT_FEE_SQL} AS monthly_fee
               FROM invoices i
               JOIN student_course_grades scg ON scg.student_id = i.student_id AND scg.course_id = i.course_id
               LEFT JOIN grades g ON g.id = scg.grade_id
               LEFT JOIN courses c ON c.id = scg.course_id
               LEFT JOIN users su ON su.id = scg.student_id
              WHERE i.student_id = $1 AND i.course_id = $2 AND i.billing_period = $3 AND i.charge_id IS NULL
                AND LOWER(COALESCE(i.status, '')) NOT IN ('paid', 'waived') AND COALESCE(i.adjustment_amount, 0) = 0
                AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status IN ('approved', 'submitted'))`,
            [studentId, courseId, period])).rows;
        for (const r of rows) {
            const monthly = Number(r.monthly_fee || 0);
            if (!(monthly > 0)) continue;
            const inr = String(r.currency || 'INR').toUpperCase() === 'INR';
            const round = (v) => inr ? Math.round(v) : Math.round(v * 100) / 100;
            let factor = 1;
            if (r.prorated_from) {
                const day = r.prorated_from instanceof Date ? r.prorated_from.getDate() : Number(String(r.prorated_from).slice(8, 10));
                factor = (daysInMonth - day + 1) / daysInMonth;
            }
            const base = round(monthly * factor);
            const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
            const off = pct > 0 ? round((base * pct) / 100) : null;
            const final = round(base - (off || 0));
            await pool.query(
                `UPDATE invoices SET amount = $1, original_amount = $2, discount_amount = $3, course_name = $4, grade_id = $5 WHERE id = $6`,
                [final, base, off, `${r.course_name || 'Course'} - ${r.grade_name || 'Grade'}`, r.grade_id, r.id]);
            console.log(`[Grade change] student ${studentId}: ${period} bill #${r.id} now ${r.grade_name} ${final}`);
        }
    };

    // Create any of this month's bills a student is due but does not have yet.
    // Same rules as the monthly run; never throws into the caller.
    const billStudentNow = async (studentId) => {
        try { await generateMonthlyInvoices(studentId); }
        catch (e) { console.error(`[MonthlyInvoices] bill-now for ${studentId} failed:`, e.message); }
    };

    // Batch's own monthly fee: a positive amount, or null (= the grade's fee).
    const batchFee = (v) => { const n = Number(v); return v !== null && v !== '' && Number.isFinite(n) && n > 0 ? n : null; };

    app.post('/api/batches', ensureAdmin, async (req, res) => {
        try {
            const batchData = req.body;
            const { batch_name, course_id, teacher_id, schedule, start_date, end_date, max_students, student_ids, mode, location_id, days, start_time, end_time, studio, time_slots, monthly_fee } = batchData;

            const result = await pool.query(
                `INSERT INTO batches (batch_name, course_id, teacher_id, schedule, start_date, end_date, max_students, student_ids, mode, location_id, days, start_time, end_time, studio, time_slots, monthly_fee)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING *`,
                [batch_name, course_id, teacher_id, JSON.stringify(schedule), start_date, end_date, max_students, student_ids || [], mode, location_id || null, days || [], start_time || null, end_time || null, studio || null, JSON.stringify(time_slots || []), batchFee(monthly_fee)]
            );
            res.status(201).json(parseBatchData(result.rows[0]));

            // Send batch allocation emails to assigned students (fire-and-forget)
            console.log(`[Batch Create] Batch: ${batch_name}, Students received: ${JSON.stringify(student_ids)}`);
            if (student_ids && student_ids.length > 0) {
                (async () => {
                    try {
                        const students = await getUsersByIds(student_ids);
                        let courseName = '';
                        let teacherName = '';
                        if (course_id) {
                            const cr = await pool.query('SELECT name FROM courses WHERE id = $1', [course_id]);
                            courseName = cr.rows[0]?.name || '';
                        }
                        if (teacher_id) {
                            const tr = await pool.query('SELECT name FROM users WHERE id = $1', [teacher_id]);
                            teacherName = tr.rows[0]?.name || '';
                        }
                        const scheduleStr = schedule ? (typeof schedule === 'string' ? schedule : JSON.stringify(schedule)) : '';
                        for (const student of students) {
                            const msg = `Congratulations! You have been allocated to a new batch.\n\n📚 Course: ${courseName || 'Not specified'}\n👥 Batch: ${batch_name}\n👨‍🏫 Teacher: ${teacherName || 'To be assigned'}\n📅 Schedule: ${scheduleStr || 'To be confirmed'}\n🚀 Start Date: ${start_date || 'To be announced'}\n\nPlease log in to your portal for more details.`;
                            sendEmailBackground(student.email, student.name, `Batch Allocation - ${courseName || batch_name}`, msg);
                            createNotificationForUser(student.id, 'Batch Allocation', `You have been added to batch "${batch_name}" for ${courseName || 'a course'}.`, 'Success');
                        }
                        console.log(`[Batch] Sent allocation emails to ${students.length} students for batch "${batch_name}"`);
                    } catch (e) {
                        console.error('[Batch] Error sending allocation emails:', e.message);
                    }
                })();
            }
        } catch (error) {
            console.error('Error creating batch:', error);
            res.status(500).json({ message: 'Server error creating batch.' });
        }
    });

    app.put('/api/batches/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { batch_name, course_id, teacher_id, schedule, start_date, end_date, max_students, student_ids, mode, location_id, days, start_time, end_time, studio, time_slots, monthly_fee } = req.body;

            // Load the full existing batch so we can MERGE: a client (e.g. the mobile
            // app) that doesn't manage a field must not wipe it. Only fields the client
            // actually sent (not undefined) override the stored values. This protects
            // schedule/student_ids set on the web from being erased by a mobile edit.
            const oldBatch = await pool.query('SELECT * FROM batches WHERE id = $1', [id]);
            if (oldBatch.rows.length === 0) {
                return res.status(404).json({ message: 'Batch not found' });
            }
            const old = oldBatch.rows[0];
            const oldStudentIds = Array.isArray(old.student_ids) ? old.student_ids : [];
            const oldTeacherId = old.teacher_id;

            const pick = (sent, existing) => (sent !== undefined ? sent : existing);
            const mergedSchedule = schedule !== undefined
                ? JSON.stringify(schedule)
                : (typeof old.schedule === 'string' ? old.schedule : JSON.stringify(old.schedule || []));
            const mergedTimeSlots = time_slots !== undefined
                ? JSON.stringify(time_slots)
                : (typeof old.time_slots === 'string' ? old.time_slots : JSON.stringify(old.time_slots || []));

            const result = await pool.query(
                `UPDATE batches SET
                    batch_name = $1, course_id = $2, teacher_id = $3, schedule = $4,
                    start_date = $5, end_date = $6, max_students = $7, student_ids = $8, mode = $9,
                    location_id = $10, days = $11, start_time = $12, end_time = $13,
                    studio = $14, time_slots = $15, monthly_fee = $17, updated_at = NOW()
                 WHERE id = $16 RETURNING *`,
                [
                    pick(batch_name, old.batch_name),
                    pick(course_id, old.course_id),
                    pick(teacher_id, old.teacher_id),
                    mergedSchedule,
                    pick(start_date, old.start_date),
                    pick(end_date, old.end_date),
                    pick(max_students, old.max_students),
                    student_ids !== undefined ? student_ids : oldStudentIds,
                    pick(mode, old.mode),
                    location_id !== undefined ? location_id : (old.location_id || null),
                    days !== undefined ? days : (old.days || []),
                    start_time !== undefined ? start_time : (old.start_time || null),
                    end_time !== undefined ? end_time : (old.end_time || null),
                    studio !== undefined ? studio : (old.studio || null),
                    mergedTimeSlots,
                    id,
                    monthly_fee !== undefined ? batchFee(monthly_fee) : old.monthly_fee,
                ]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Batch not found' });
            }
            // Saving the batch fee also re-prices this month's unpaid bills
            // (a no-op for bills already at that amount).
            let repriced = 0;
            if (monthly_fee !== undefined || Number(result.rows[0].monthly_fee) > 0) {
                repriced = await repriceBatchMonth(result.rows[0]).catch(e => { console.error('[Batch fee] re-price failed:', e.message); return 0; });
            }
            res.json({ ...parseBatchData(result.rows[0]), repriced_bills: repriced });

            // Send emails to newly added students only (fire-and-forget)
            console.log(`[Batch Update] Batch: ${batch_name}, Old students: ${JSON.stringify(oldStudentIds)}, New students: ${JSON.stringify(student_ids)}`);
            const newStudentIds = (student_ids || []).filter(sid => !oldStudentIds.includes(sid) && !oldStudentIds.includes(Number(sid)) && !oldStudentIds.includes(String(sid)));
            console.log(`[Batch Update] Newly added students: ${JSON.stringify(newStudentIds)}`);
            if (newStudentIds.length > 0) {
                (async () => {
                    try {
                        const students = await getUsersByIds(newStudentIds.map(Number));
                        // Use the persisted batch row so this works even on a partial edit.
                        const batchRow = result.rows[0] || {};
                        const bName = batchRow.batch_name || batch_name;
                        const bCourseId = batchRow.course_id;
                        let courseName = '';
                        let teacherName = '';
                        if (bCourseId) {
                            const cr = await pool.query('SELECT name FROM courses WHERE id = $1', [bCourseId]);
                            courseName = cr.rows[0]?.name || '';
                        }
                        if (batchRow.teacher_id) {
                            const tr = await pool.query('SELECT name FROM users WHERE id = $1', [batchRow.teacher_id]);
                            teacherName = tr.rows[0]?.name || '';
                        }
                        // Build the per-day schedule text from time_slots.
                        let slots = batchRow.time_slots;
                        if (typeof slots === 'string') { try { slots = JSON.parse(slots || '[]'); } catch (_) { slots = []; } }
                        const scheduleText = (Array.isArray(slots) && slots.length)
                            ? slots.map(s => `${String(s.day || '').slice(0, 3)} ${s.start_time || ''}-${s.end_time || ''}`.trim()).join(', ')
                            : 'To be confirmed';

                        for (const student of students) {
                            // The student's grade in this batch's course.
                            let gradeName = '';
                            if (bCourseId) {
                                const gr = await pool.query(
                                    `SELECT g.name FROM student_course_grades scg
                                     JOIN grades g ON scg.grade_id = g.id
                                     WHERE scg.student_id = $1 AND scg.course_id = $2 LIMIT 1`,
                                    [student.id, bCourseId]);
                                gradeName = gr.rows[0]?.name || '';
                            }
                            const line = `${courseName || 'Course'}${gradeName ? ' • ' + gradeName : ''} • Batch ${bName} (${scheduleText})`;
                            const emailMsg = `Congratulations! Your enrollment is confirmed.\n\n📚 Course: ${courseName || 'Not specified'}\n🎓 Grade: ${gradeName || 'To be assigned'}\n👥 Batch: ${bName}\n👨‍🏫 Teacher: ${teacherName || 'To be assigned'}\n📅 Schedule: ${scheduleText}\n\nPlease log in to your portal for more details.`;
                            sendEmailBackground(student.email, student.name, `Enrollment Confirmed - ${courseName || bName}`, emailMsg);
                            createNotificationForUser(student.id, 'Enrollment Confirmed', `You've been enrolled — ${line}.`, 'Success');
                        }
                        console.log(`[Batch] Sent allocation emails to ${students.length} newly added students for batch "${batch_name}"`);
                    } catch (e) {
                        console.error('[Batch] Error sending allocation emails:', e.message);
                    }
                })();
            }

            // Detect teacher change and notify students (fire-and-forget)
            if (teacher_id && oldTeacherId && Number(teacher_id) !== Number(oldTeacherId)) {
                (async () => {
                    try {
                        const teacherResult = await pool.query('SELECT name FROM users WHERE id = $1', [teacher_id]);
                        const newTeacherName = teacherResult.rows[0]?.name || 'a new teacher';
                        const allIds = (student_ids || []).map(Number).filter(id => !isNaN(id));
                        if (allIds.length > 0) {
                            const students = await getUsersByIds(allIds);
                            for (const student of students) {
                                createNotificationForUser(student.id, 'Teacher Changed',
                                    `Your batch "${batch_name}" teacher has been changed to ${newTeacherName}.`, 'Info');
                            }
                            console.log(`[Batch] Teacher change notified ${students.length} students for batch "${batch_name}"`);
                        }
                    } catch (e) {
                        console.error('[Batch] Error sending teacher change notifications:', e.message);
                    }
                })();
            }

            // Detect removed students and notify them (fire-and-forget)
            const removedStudentIds = oldStudentIds.filter(sid =>
                !(student_ids || []).includes(sid) &&
                !(student_ids || []).includes(Number(sid)) &&
                !(student_ids || []).includes(String(sid))
            );
            if (removedStudentIds.length > 0) {
                (async () => {
                    try {
                        const removedStudents = await getUsersByIds(removedStudentIds.map(Number));
                        for (const student of removedStudents) {
                            createNotificationForUser(student.id, 'Batch Removal',
                                `You have been removed from batch "${batch_name}".`, 'Warning');
                            sendEmailBackground(student.email, student.name, `Batch Update - ${batch_name}`,
                                `You have been removed from batch "${batch_name}". Please contact your administrator if you have any questions.`);
                        }
                        console.log(`[Batch] Removal notified ${removedStudents.length} students for batch "${batch_name}"`);
                    } catch (e) {
                        console.error('[Batch] Error sending removal notifications:', e.message);
                    }
                })();
            }
        } catch (error) {
            console.error('Error updating batch:', error);
            res.status(500).json({ message: 'Server error updating batch.' });
        }
    });

    // Assign (or clear) a batch's teacher. Used by Add Teacher, where the admin
    // picks the batches the new teacher takes over.
    app.put('/api/batches/:id/teacher', ensureAdmin, async (req, res) => {
        try {
            const { teacher_id } = req.body || {};
            const result = await pool.query(
                'UPDATE batches SET teacher_id = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
                [teacher_id || null, req.params.id]
            );
            if (result.rows.length === 0) return res.status(404).json({ message: 'Batch not found' });
            res.json(parseBatchData(result.rows[0]));
        } catch (error) {
            console.error('Error setting batch teacher:', error);
            res.status(500).json({ message: 'Server error setting the batch teacher.' });
        }
    });

    // Add students to a batch without touching the rest of it (Add Student).
    // Existing members are kept and duplicates ignored.
    app.post('/api/batches/:id/students', ensureAdmin, async (req, res) => {
        try {
            const ids = Array.isArray(req.body?.student_ids) ? req.body.student_ids : [];
            if (ids.length === 0) return res.status(400).json({ message: 'No students given.' });
            const result = await pool.query(
                `UPDATE batches
                 SET student_ids = (
                       SELECT ARRAY(SELECT DISTINCT unnest(COALESCE(student_ids, '{}') || $1::int[]))
                     ),
                     updated_at = NOW()
                 WHERE id = $2 RETURNING *`,
                [ids.map(Number).filter(n => !Number.isNaN(n)), req.params.id]
            );
            if (result.rows.length === 0) return res.status(404).json({ message: 'Batch not found' });
            res.json(parseBatchData(result.rows[0]));
        } catch (error) {
            console.error('Error adding students to batch:', error);
            res.status(500).json({ message: 'Server error adding students to the batch.' });
        }
    });

    app.delete('/api/batches/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM batches WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Batch not found' });
            }
            res.json({ message: 'Batch deleted successfully' });
        } catch (error) {
            console.error('Error deleting batch:', error);
            res.status(500).json({ message: 'Server error deleting batch.' });
        }
    });

    // Get batch with populated details (teacher name, course name, student names)
    // Admins, and the batch's own teacher: a teacher needs the names, parents
    // and phone numbers of the students in front of them.
    app.get('/api/batches/:id/details', ensureAuthenticated, async (req, res) => {
        try {
            const { id } = req.params;
            const batchResult = await pool.query('SELECT * FROM batches WHERE id = $1', [id]);
            if (batchResult.rows.length === 0) {
                return res.status(404).json({ message: 'Batch not found' });
            }
            const batch = parseBatchData(batchResult.rows[0]);
            if (!(await teachesBatch(req, batch))) {
                return res.status(403).json({ message: 'This batch belongs to another teacher.' });
            }

            // Get teacher name
            let teacherName = null;
            if (batch.teacher_id) {
                const teacherResult = await pool.query('SELECT name FROM users WHERE id = $1', [batch.teacher_id]);
                teacherName = teacherResult.rows[0]?.name || null;
            }

            // Get course name
            let courseName = null;
            if (batch.course_id) {
                const courseResult = await pool.query('SELECT name FROM courses WHERE id = $1', [batch.course_id]);
                courseName = courseResult.rows[0]?.name || null;
            }

            // Get student names
            const studentIds = batch.student_ids || [];
            let students = [];
            if (studentIds.length > 0) {
                const studentResult = await pool.query(
                    `SELECT u.id, u.name, u.email, u.user_id, u.contact_number, u.father_name AS parent_name,
                            u.class_preference, u.photo_url, g.name AS grade
                       FROM users u
                       LEFT JOIN student_course_grades scg ON scg.student_id = u.id AND scg.course_id = $2
                       LEFT JOIN grades g ON g.id = scg.grade_id
                      WHERE u.id = ANY($1) AND u.is_deleted = false
                      ORDER BY u.name`,
                    [studentIds, batch.course_id || null]
                );
                students = studentResult.rows;
            }

            // Get location name
            let locationName = null;
            if (batch.location_id) {
                const locResult = await pool.query('SELECT name FROM locations WHERE id = $1', [batch.location_id]);
                locationName = locResult.rows[0]?.name || null;
            }

            res.json({
                ...batch,
                teacher_name: teacherName,
                course_name: courseName,
                location_name: locationName,
                students: students,
            });
        } catch (error) {
            console.error('Error fetching batch details:', error);
            res.status(500).json({ message: 'Server error fetching batch details.' });
        }
    });

    // Transfer student between batches
    // Move one student from a batch to another batch of the same course, in
    // one transaction. Ids are compared as numbers (the app and website send
    // strings or numbers; comparing raw values left the student in both).
    // Grades and fees belong to the course, so they are unchanged.
    app.post('/api/batches/transfer', ensureAdmin, async (req, res) => {
        const studentId = Number(req.body && req.body.studentId);
        const fromBatchId = Number(req.body && req.body.fromBatchId);
        const toBatchId = Number(req.body && req.body.toBatchId);
        if (!studentId || !fromBatchId || !toBatchId) {
            return res.status(400).json({ message: 'studentId, fromBatchId, and toBatchId are required.' });
        }
        if (fromBatchId === toBatchId) {
            return res.status(400).json({ message: 'The student is already in that batch.' });
        }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const rows = (await client.query(
                'SELECT id, course_id, student_ids FROM batches WHERE id = ANY($1::int[]) FOR UPDATE',
                [[fromBatchId, toBatchId]])).rows;
            const from = rows.find(r => r.id === fromBatchId);
            const to = rows.find(r => r.id === toBatchId);
            if (!from) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'Source batch not found.' }); }
            if (!to) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'Destination batch not found.' }); }
            const fromIds = (from.student_ids || []).map(Number);
            if (!fromIds.includes(studentId)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'That student is not in the source batch.' });
            }
            if (from.course_id && to.course_id && Number(from.course_id) !== Number(to.course_id)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'Both batches must be for the same course. To change course, edit the student instead.' });
            }
            const toIds = (to.student_ids || []).map(Number);
            await client.query('UPDATE batches SET student_ids = $1, updated_at = NOW() WHERE id = $2',
                [fromIds.filter(id => id !== studentId), fromBatchId]);
            await client.query('UPDATE batches SET student_ids = $1, updated_at = NOW() WHERE id = $2',
                [toIds.includes(studentId) ? toIds : [...toIds, studentId], toBatchId]);
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            client.release();
            console.error('Error transferring student:', error);
            return res.status(500).json({ message: 'Server error transferring student.' });
        }
        client.release();
        try {
            // Return both updated batches
            const [updatedFrom, updatedTo] = await Promise.all([
                pool.query('SELECT * FROM batches WHERE id = $1', [fromBatchId]),
                pool.query('SELECT * FROM batches WHERE id = $1', [toBatchId]),
            ]);

            res.json({
                from: parseBatchData(updatedFrom.rows[0]),
                to: parseBatchData(updatedTo.rows[0]),
            });

            // Send transfer notification to the student (fire-and-forget)
            (async () => {
                try {
                    const fromName = updatedFrom.rows[0]?.batch_name || 'Unknown';
                    const toName = updatedTo.rows[0]?.batch_name || 'Unknown';
                    let courseName = '';
                    const courseId = updatedTo.rows[0]?.course_id;
                    if (courseId) {
                        const cr = await pool.query('SELECT name FROM courses WHERE id = $1', [courseId]);
                        courseName = cr.rows[0]?.name || '';
                    }

                    createNotificationForUser(studentId, 'Batch Transfer',
                        `You have been transferred from batch "${fromName}" to batch "${toName}"${courseName ? ` for ${courseName}` : ''}.`, 'Info');

                    const students = await getUsersByIds([studentId]);
                    if (students.length > 0) {
                        const msg = `Your batch has been changed.\n\n🔄 Previous Batch: ${fromName}\n👥 New Batch: ${toName}\n📚 Course: ${courseName || 'Not specified'}\n\nPlease log in to your portal for more details.`;
                        sendEmailBackground(students[0].email, students[0].name, `Batch Transfer - ${courseName || toName}`, msg);
                    }
                    console.log(`[Batch Transfer] Notified student ${studentId}: ${fromName} → ${toName}`);
                } catch (e) {
                    console.error('[Batch Transfer] Error sending notification:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error transferring student:', error);
            res.status(500).json({ message: 'Server error transferring student.' });
        }
    });

    // --- Share Content API (for mobile app) ---
    app.post('/api/share-content', ensureAdmin, async (req, res) => {
        try {
            const { content_id, content_type, recipient_ids, send_email } = req.body;
            if (!content_id || !content_type || !recipient_ids || recipient_ids.length === 0) {
                return res.status(400).json({ message: 'content_id, content_type, and recipient_ids are required.' });
            }

            const tableMap = {
                'Event': { table: 'events', titleCol: 'title' },
                'Notice': { table: 'notices', titleCol: 'title' },
                'BookMaterial': { table: 'book_materials', titleCol: 'title' },
                'GradeExam': { table: 'grade_exams', titleCol: 'exam_name' },
            };
            const config = tableMap[content_type];
            if (!config) return res.status(400).json({ message: 'Invalid content_type. Must be Event, Notice, BookMaterial, or GradeExam.' });

            // Update recipient_ids on the content record
            const contentResult = await pool.query(
                `UPDATE ${config.table} SET recipient_ids = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
                [recipient_ids, content_id]
            );
            if (contentResult.rows.length === 0) {
                return res.status(404).json({ message: `${content_type} not found.` });
            }

            const contentTitle = contentResult.rows[0][config.titleCol];
            res.json({ success: true, message: `Shared with ${recipient_ids.length} recipients.` });

            // Fire-and-forget: create notifications + send emails + push
            (async () => {
                try {
                    const users = await getUsersByIds(recipient_ids);
                    const eventKey = { Event: 'content.event', Notice: 'content.notice', BookMaterial: 'content.material', GradeExam: 'content.grade_exam' }[content_type];
                    for (const user of users) {
                        createNotificationForUser(user.id, `New ${content_type}`,
                            `New ${content_type.toLowerCase()}: "${contentTitle}".`, 'Info', eventKey);
                        if (send_email) {
                            sendEmailBackground(user.email, user.name,
                                `${content_type}: ${contentTitle}`,
                                `A new ${content_type.toLowerCase()} "${contentTitle}" has been shared with you. Please log in to your portal for details.`, eventKey);
                        }
                    }
                    console.log(`[ShareContent] Shared ${content_type} "${contentTitle}" with ${users.length} users`);
                } catch (e) {
                    console.error(`[ShareContent] Error sending notifications for ${content_type}:`, e.message);
                }
            })();
        } catch (error) {
            console.error('Error sharing content:', error);
            res.status(500).json({ message: 'Server error sharing content.' });
        }
    });

    // --- File Upload API Endpoint ---
    // A material's file. Returns the path to store as book_materials.file_url
    // (relative, so it works on the website and in the app).
    app.post('/api/upload/material', ensureAdmin, (req, res) => {
        uploadMaterial.single('file')(req, res, (err) => {
            if (err) return res.status(400).json({ message: err.message || 'Upload failed.' });
            if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });
            const isPdf = path.extname(req.file.originalname).toLowerCase() === '.pdf';
            res.json({ url: `/uploads/materials/${req.file.filename}`, file_type: isPdf ? 'PDF' : 'Image', name: req.file.originalname });
        });
    });

    app.post('/api/upload/icon', ensureAdmin, upload.single('icon'), async (req, res) => {
        try {
            if (!req.file) {
                return res.status(400).json({ message: 'No file uploaded' });
            }

            // Build the URL for the uploaded file
            const protocol = req.protocol;
            const host = req.get('host');
            const fileUrl = `${protocol}://${host}/uploads/icons/${req.file.filename}`;

            console.log(`[Upload] Icon uploaded: ${req.file.filename}`);

            res.json({
                message: 'File uploaded successfully',
                filename: req.file.filename,
                url: fileUrl,
                path: `/uploads/icons/${req.file.filename}`
            });
        } catch (error) {
            console.error('Error uploading file:', error);
            res.status(500).json({ message: 'Server error uploading file.' });
        }
    });

    // Delete uploaded icon
    app.delete('/api/upload/icon/:filename', ensureSuperAdmin, async (req, res) => {
        try {
            const { filename } = req.params;
            const filePath = path.join(ICONS_DIR, filename);

            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
                console.log(`[Upload] Icon deleted: ${filename}`);
                res.json({ message: 'File deleted successfully' });
            } else {
                res.status(404).json({ message: 'File not found' });
            }
        } catch (error) {
            console.error('Error deleting file:', error);
            res.status(500).json({ message: 'Server error deleting file.' });
        }
    });

    // --- Course Management API Endpoints ---
    app.post('/api/courses', ensureAdmin, async (req, res) => {
        try {
            const { name, description, icon, image } = req.body;
            const result = await pool.query(
                'INSERT INTO courses (name, description, icon, image) VALUES ($1, $2, $3, $4) RETURNING *',
                [name, description, icon, image]
            );
            res.status(201).json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'New Course',
                            `New course added: "${name}".`,
                            'Info'
                        );
                    }
                    console.log(`[Course] Notified ${users.length} users for new course "${name}"`);
                } catch (e) {
                    console.error('[Course] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating course:', error);
            res.status(500).json({ message: 'Server error creating course.' });
        }
    });

    app.get('/api/courses/:id', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM courses WHERE id = $1', [req.params.id]);
            if (result.rows.length === 0) return res.status(404).json({ message: 'Course not found' });
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error fetching course:', error);
            res.status(500).json({ message: 'Server error fetching course.' });
        }
    });

    app.put('/api/courses/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { name, description, icon, image } = req.body;
            const result = await pool.query(
                'UPDATE courses SET name = $1, description = $2, icon = $3, image = $4, updated_at = NOW() WHERE id = $5 RETURNING *',
                [name, description, icon, image, id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Course not found' });
            }
            res.json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'Course Updated',
                            `Course updated: "${name}".`,
                            'Info'
                        );
                    }
                    console.log(`[Course] Notified ${users.length} users for course update "${name}"`);
                } catch (e) {
                    console.error('[Course] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error updating course:', error);
            res.status(500).json({ message: 'Server error updating course.' });
        }
    });

    app.delete('/api/courses/:id', ensureSuperAdmin, async (req, res) => {
        const client = await pool.connect();
        try {
            const { id } = req.params;
            await client.query('BEGIN');

            // Check if course exists
            const courseCheck = await client.query('SELECT id, name FROM courses WHERE id = $1', [id]);
            if (courseCheck.rows.length === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ message: 'Course not found' });
            }
            const courseName = courseCheck.rows[0].name;

            // The CASCADE constraints should handle batches, book_materials, and fee_structures automatically
            // demo_bookings has ON DELETE SET NULL
            // But to be safe and get proper counts, we'll manually check and delete

            const batchesResult = await client.query('SELECT COUNT(*) as count FROM batches WHERE course_id = $1', [id]);
            const materialsResult = await client.query('SELECT COUNT(*) as count FROM book_materials WHERE course_id = $1', [id]);
            const feeResult = await client.query('SELECT COUNT(*) as count FROM fee_structures WHERE course_id = $1', [id]);

            // Delete the course (CASCADE will handle related records)
            await client.query('DELETE FROM courses WHERE id = $1', [id]);

            await client.query('COMMIT');

            console.log(`[Course Delete] Deleted course "${courseName}" (ID: ${id}). Cascaded: ${batchesResult.rows[0].count} batches, ${materialsResult.rows[0].count} materials, ${feeResult.rows[0].count} fee structures.`);

            res.json({
                message: 'Course deleted successfully',
                deletedCourse: courseName,
                cascadedDeletions: {
                    batches: parseInt(batchesResult.rows[0].count),
                    materials: parseInt(materialsResult.rows[0].count),
                    feeStructures: parseInt(feeResult.rows[0].count)
                }
            });
        } catch (error) {
            await client.query('ROLLBACK');
            console.error('Error deleting course:', error);
            res.status(500).json({
                message: 'Server error deleting course.',
                error: error.message,
                details: error.detail || 'Check if course is referenced by other records.'
            });
        } finally {
            client.release();
        }
    });

    // --- Notification API Endpoints ---
    // --- App version gate --------------------------------------------------
    // The app compares its own build number with these on startup. Below the
    // minimum it blocks with "update required"; below the latest it shows a
    // dismissible banner. Build numbers, not version names, because they are
    // integers and always increase.
    const APP_VERSION_KEYS = {
        android_latest_build: '0',
        android_minimum_build: '0',
        android_version_name: '',
        android_store_url: 'https://play.google.com/store/apps/details?id=com.nadanaloga.nadanaloga_mobile',
        update_message: '',
        // Where families pay by UPI while online payment (Razorpay) is off.
        // HDFC SmartHub Vyapar merchant ID (a business ID: Google Pay accepts
        // pre-filled payments to it, unlike the earlier personal ID).
        upi_id: 'Vyapar.170154547897@hdfcbank',
        upi_payee_name: 'TAMIL THENDRAL B',
        // Merchant fields from the bank's own QR (Bharat QR): without them UPI
        // apps treat the payment as person-to-person, and a merchant-only ID
        // fails with "receiver's UPI ID not available".
        upi_merchant_code: '8211',
        upi_txn_ref: 'STQD346925817398850995',
        // 'yes' = the link fills in the amount and note. Off for a bank's
        // static merchant ID: Google Pay rejects an unsigned merchant link
        // with an amount, while the same link without one (exactly what the
        // bank's QR holds) goes through and the family types the amount.
        upi_prefill_amount: 'no',
        // The bank's own QR, exactly (its text). Scanning it is what works
        // for a shop-counter merchant ID such as HDFC SmartHub Vyapar, so the
        // app shows this QR and lets the family save it to scan from photos.
        upi_qr_text: '0002010102110216440384363591390604165220240363591392061661000303635913900825HDFC00000015020008848527226460010A0000005240128VYAPAR.170154547897@HDFCBANK27420010A0000005240124STQD346925817398850995825204821153033565802IN5916TAMIL THENDRAL B6007chennai610660007362400524STQD346925817398850995820708363591396304be5e',
        // 'yes' shows the Google Pay / PhonePe / Paytm / CRED buttons that open
        // the app with the bill filled in (the academy QR is shown below them
        // either way). The academy wants them on; note the HDFC counter
        // merchant ID refuses payments started from a link until HDFC enables
        // app/intent payments, so families then use the QR.
        upi_app_links: 'yes',
        // The open-in-app buttons may use a different UPI ID from the QR:
        // the HDFC counter merchant ID refuses payments started from app
        // links, while the owner's personal Google Pay ID accepts them (Google
        // Pay sometimes asks to retry). Empty = use upi_id for the buttons too.
        // How families pay in the app: 'upload' = the bill button opens the
        // screenshot upload directly ("Upload payment screenshot · ₹X");
        // 'upi' = the Pay sheet with UPI app buttons and the QR first.
        fee_pay_mode: 'upload',
        upi_button_id: 'thendralmadhan-1@okhdfcbank',
        upi_button_name: 'NADANALOGA NATYALAYA',
        // Instagram reels strip on the families' app home ('true' / 'false').
        instagram_reels_enabled: 'true',
    };

    const readAppSettings = async (keys) => {
        const out = { ...keys };
        try {
            const { rows } = await pool.query(
                'SELECT key, value FROM app_settings WHERE key = ANY($1)', [Object.keys(keys)]
            );
            for (const r of rows) if (r.value !== null) out[r.key] = r.value;
        } catch (e) {
            console.error('[AppSettings] read failed, using defaults:', e.message);
        }
        return out;
    };

    // Apps before this build never told the server which build they run, so a
    // phone with no build on record is on something older than this.
    const FIRST_BUILD_REPORTING_ITSELF = 25;

    /**
     * Push "a new version is ready" to Android phones still on an older build.
     * Sent once per build number, and only if Admin -> Notification settings
     * allows it. Returns how many phones it reached (0 when nothing was sent).
     */
    const notifyAppUpdate = async (settings) => {
        const latest = Number(settings.android_latest_build) || 0;
        if (latest <= 0 || !firebaseMessaging) return 0;
        if (!(await channelsFor('app.update_available')).push) return 0;
        // Claim this build in one statement, so two requests arriving together
        // cannot both send.
        const claim = await pool.query(
            `INSERT INTO app_settings (key, value, updated_at) VALUES ('android_update_push_build', $1, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
               WHERE COALESCE(NULLIF(app_settings.value, '')::int, 0) < EXCLUDED.value::int
             RETURNING key`,
            [String(latest)]
        );
        if (claim.rowCount === 0) return 0;

        const { rows } = await pool.query(
            `SELECT DISTINCT fcm_token FROM user_fcm_tokens
              WHERE is_active = true AND device_type = 'android'
                AND (app_build < $1 OR (app_build IS NULL AND $1 >= $2))`,
            [latest, FIRST_BUILD_REPORTING_ITSELF]
        );
        const name = String(settings.android_version_name || '').trim();
        const title = name ? `Nadanaloga ${name} is ready` : 'A new version of Nadanaloga is ready';
        const body = String(settings.update_message || '').trim() || 'Tap to update the app.';
        const tokens = rows.map(r => r.fcm_token);
        let sent = 0;
        for (let i = 0; i < tokens.length; i += 500) {
            const chunk = tokens.slice(i, i + 500);
            const response = await firebaseMessaging.sendEachForMulticast({
                tokens: chunk,
                notification: { title, body },
                data: { type: 'app_update', build: String(latest) },
                android: { priority: 'high', notification: { sound: 'default', channelId: 'nadanaloga_notifications' } },
            });
            sent += response.successCount;
            response.responses.forEach((resp, idx) => {
                const code = resp.error && resp.error.code;
                if (code === 'messaging/invalid-registration-token' || code === 'messaging/registration-token-not-registered') {
                    pool.query('UPDATE user_fcm_tokens SET is_active = false WHERE fcm_token = $1', [chunk[idx]]).catch(() => {});
                }
            });
        }
        console.log(`[AppUpdate] build ${latest}: push sent to ${sent} of ${tokens.length} Android phones`);
        return sent;
    };

    // A newer build counts as released once this many phones run it — a
    // single phone could be someone testing a build before it is published.
    const PHONES_TO_TRUST_A_NEW_BUILD = 3;

    /**
     * Nobody has to type the latest build in by hand: phones report the build
     * they run, and once a few are on a newer one it becomes the latest and
     * the phones still behind are told. Admin -> App update can still set it.
     */
    const adoptNewerBuild = async (build, versionName) => {
        const current = await readAppSettings(APP_VERSION_KEYS);
        if (build <= (Number(current.android_latest_build) || 0)) return;
        const { rows } = await pool.query(
            `SELECT COUNT(DISTINCT fcm_token)::int AS n FROM user_fcm_tokens
              WHERE is_active = true AND device_type = 'android' AND app_build >= $1`,
            [build]
        );
        if (rows[0].n < PHONES_TO_TRUST_A_NEW_BUILD) return;
        const name = /^\d+(\.\d+){1,3}$/.test(String(versionName || '')) ? String(versionName) : '';
        // The old release's message would be wrong for this one.
        const values = { android_latest_build: String(build), android_version_name: name, update_message: '' };
        for (const [k, v] of Object.entries(values)) {
            await pool.query(
                `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
                [k, v]
            );
        }
        console.log(`[AppUpdate] build ${build} is on ${rows[0].n} phones: now the latest build`);
        await notifyAppUpdate({ ...current, ...values });
    };

    // Public: the app asks this before anyone has signed in.
    app.get('/api/app-version', async (req, res) => {
        try {
            const s = await readAppSettings(APP_VERSION_KEYS);
            res.json({
                latest_build: Number(s.android_latest_build) || 0,
                minimum_build: Number(s.android_minimum_build) || 0,
                version_name: s.android_version_name || '',
                store_url: s.android_store_url || APP_VERSION_KEYS.android_store_url,
                message: s.update_message || '',
            });
        } catch (error) {
            console.error('Error reading app version:', error);
            // Never block the app on this: zeros mean "nothing to do".
            res.json({ latest_build: 0, minimum_build: 0, version_name: '', store_url: '', message: '' });
        }
    });

    app.get('/api/app-settings', ensureAdmin, async (req, res) => {
        try {
            res.json(await readAppSettings(APP_VERSION_KEYS));
        } catch (error) {
            console.error('Error reading app settings:', error);
            res.status(500).json({ message: 'Server error reading app settings.' });
        }
    });

    app.put('/api/app-settings', ensureAdmin, async (req, res) => {
        const body = req.body || {};
        const keys = Object.keys(APP_VERSION_KEYS).filter(k => body[k] !== undefined);
        if (keys.length === 0) return res.status(400).json({ message: 'Nothing to save.' });
        try {
            for (const k of keys) {
                await pool.query(
                    `INSERT INTO app_settings (key, value, updated_at, updated_by)
                     VALUES ($1, $2, NOW(), $3)
                     ON CONFLICT (key) DO UPDATE
                       SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
                    [k, String(body[k] ?? ''), req.session.user?.id || null]
                );
            }
            const saved = await readAppSettings(APP_VERSION_KEYS);
            let pushed = 0;
            if (keys.includes('android_latest_build')) {
                try { pushed = await notifyAppUpdate(saved); }
                catch (e) { console.error('[AppUpdate] push failed:', e.message); }
            }
            res.json({ ...saved, update_push_sent: pushed });
        } catch (error) {
            console.error('Error saving app settings:', error);
            res.status(500).json({ message: 'Server error saving app settings.' });
        }
    });

    // --- Instagram reels ---------------------------------------------------
    // The academy's own Instagram account, read with a token kept only in the
    // server environment (INSTAGRAM_ACCESS_TOKEN). Reels are pulled hourly and
    // stored with their cover picture; families see them on the app home and
    // tap through to Instagram. Admin can hide a reel or turn the strip off.
    const INSTAGRAM_ACCOUNT_ID = process.env.INSTAGRAM_ACCOUNT_ID || '17841405756443727';
    const INSTAGRAM_PROFILE_URL = process.env.INSTAGRAM_PROFILE_URL || 'https://www.instagram.com/nadanaloga_chennai/';
    const instagramStatus = { last_run: null, ok: null, error: null, fetched: 0, added: 0 };
    let instagramRunning = false;

    const syncInstagram = async () => {
        const token = String(process.env.INSTAGRAM_ACCESS_TOKEN || '').trim();
        if (!token) { instagramStatus.error = 'INSTAGRAM_ACCESS_TOKEN is not set on the server.'; instagramStatus.ok = false; return instagramStatus; }
        if (instagramRunning) return instagramStatus;
        instagramRunning = true;
        try {
            const fields = 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp';
            let url = `https://graph.facebook.com/v21.0/${encodeURIComponent(INSTAGRAM_ACCOUNT_ID)}/media?fields=${fields}&limit=50&access_token=${encodeURIComponent(token)}`;
            const items = [];
            for (let page = 0; url && page < 3; page++) {
                const r = await fetch(url);
                const j = await r.json().catch(() => ({}));
                if (!r.ok || j.error) throw new Error((j.error && j.error.message) || `Instagram answered ${r.status}`);
                items.push(...(j.data || []));
                url = j.paging && j.paging.next;
            }
            const reels = items.filter(m => m.media_product_type === 'REELS' || m.media_type === 'VIDEO');
            const have = new Map((await pool.query('SELECT id, thumb IS NOT NULL AS has_thumb FROM instagram_media')).rows.map(r => [r.id, r.has_thumb]));
            let added = 0;
            for (const m of reels) {
                let thumb = null, thumbType = null;
                const picture = m.thumbnail_url || (m.media_type !== 'VIDEO' ? m.media_url : null);
                if (!have.get(m.id) && picture) {
                    try {
                        const ir = await fetch(picture);
                        const buf = Buffer.from(await ir.arrayBuffer());
                        if (ir.ok && buf.length > 0 && buf.length < 3 * 1024 * 1024) { thumb = buf; thumbType = ir.headers.get('content-type') || 'image/jpeg'; }
                    } catch (e) { console.error('[Instagram] cover download failed:', e.message); }
                }
                if (!have.has(m.id)) added++;
                await pool.query(
                    `INSERT INTO instagram_media (id, caption, permalink, media_type, product_type, posted_at, thumb, thumb_type, video_url, fetched_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
                     ON CONFLICT (id) DO UPDATE SET caption = EXCLUDED.caption, permalink = EXCLUDED.permalink,
                         media_type = EXCLUDED.media_type, product_type = EXCLUDED.product_type, posted_at = EXCLUDED.posted_at,
                         thumb = COALESCE(EXCLUDED.thumb, instagram_media.thumb), thumb_type = COALESCE(EXCLUDED.thumb_type, instagram_media.thumb_type),
                         video_url = EXCLUDED.video_url, fetched_at = NOW()`,
                    [m.id, m.caption || null, m.permalink || null, m.media_type || null, m.media_product_type || null, m.timestamp || null, thumb, thumbType,
                     m.media_type === 'VIDEO' ? (m.media_url || null) : null]);
            }
            // Reels deleted on Instagram leave the app too (only when the
            // account answered with a full first page, so a hiccup never wipes the list).
            if (reels.length) {
                await pool.query('DELETE FROM instagram_media WHERE id <> ALL($1::text[]) AND posted_at >= $2',
                    [reels.map(m => m.id), reels[reels.length - 1].timestamp]);
            }
            Object.assign(instagramStatus, { last_run: new Date().toISOString(), ok: true, error: null, fetched: reels.length, added });
        } catch (e) {
            // Never log the token: messages from Instagram do not include it.
            console.error('[Instagram] sync failed:', e.message);
            Object.assign(instagramStatus, { last_run: new Date().toISOString(), ok: false, error: e.message });
        } finally {
            instagramRunning = false;
        }
        return instagramStatus;
    };

    // Instagram's video addresses are signed and stop working after a while,
    // so the app is never given one directly: it gets our own link, which
    // hands over a fresh address each time (see /api/instagram/video/:id).
    // The link is absolute because the phone's video player needs a full one.
    const reelVideoLink = (req, id) => {
        const host = String((req && req.get && req.get('host')) || '');
        const origin = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
            ? `${req.protocol}://${host}`
            : String(process.env.PUBLIC_SITE_URL || 'https://nadanaloga.com').replace(/\/+$/, '');
        return `${origin}/api/instagram/video/${encodeURIComponent(id)}`;
    };
    const reelRow = (r, req) => ({
        id: r.id,
        caption: r.caption ? String(r.caption).replace(/\s+/g, ' ').trim().slice(0, 160) : '',
        permalink: r.permalink,
        posted_at: r.posted_at,
        thumb_url: r.has_thumb ? `/api/instagram/thumb/${encodeURIComponent(r.id)}` : null,
        // null = Instagram does not give this reel's video (licensed music).
        video_url: r.video_url ? reelVideoLink(req, r.id) : null,
        hidden: r.hidden === true,
    });

    // When the signed address in a stored video_url stops working (its "oe"
    // parameter is the expiry, in hex seconds). Unknown = treat as short-lived.
    const reelUrlGoodUntil = (url, fetchedAt) => {
        const m = /[?&]oe=([0-9A-Fa-f]{6,12})(?:&|$)/.exec(String(url || ''));
        if (m) return parseInt(m[1], 16) * 1000;
        return (fetchedAt ? new Date(fetchedAt).getTime() : 0) + 6 * 3600 * 1000;
    };

    // Plays a reel: sends the player on to Instagram's video file, asking
    // Instagram for a fresh address first when the stored one is about to expire.
    app.get('/api/instagram/video/:id', async (req, res) => {
        try {
            const id = String(req.params.id);
            const row = (await pool.query('SELECT video_url, fetched_at, hidden FROM instagram_media WHERE id = $1', [id])).rows[0];
            if (!row) return res.status(404).end();
            let url = row.video_url || null;
            const token = String(process.env.INSTAGRAM_ACCESS_TOKEN || '').trim();
            if (token && (!url || reelUrlGoodUntil(url, row.fetched_at) - Date.now() < 2 * 3600 * 1000)) {
                try {
                    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(id)}?fields=media_type,media_url&access_token=${encodeURIComponent(token)}`);
                    const j = await r.json().catch(() => ({}));
                    if (r.ok && !j.error) {
                        url = j.media_type === 'VIDEO' ? (j.media_url || null) : null;
                        await pool.query('UPDATE instagram_media SET video_url = $2, fetched_at = NOW() WHERE id = $1', [id, url]);
                    } else {
                        console.error('[Instagram] fresh video address refused:', (j.error && j.error.message) || r.status);
                    }
                } catch (e) { console.error('[Instagram] fresh video address failed:', e.message); }
            }
            if (!url) return res.status(404).end();
            res.set('Cache-Control', 'no-store');
            res.redirect(302, url);
        } catch (error) {
            console.error('Error opening reel video:', error);
            res.status(500).end();
        }
    });

    // Families' app: the visible reels, newest first. Public Instagram content,
    // so no sign-in is needed (the cover pictures load as plain images).
    app.get('/api/instagram/reels', async (req, res) => {
        try {
            const settings = await readAppSettings({ instagram_reels_enabled: APP_VERSION_KEYS.instagram_reels_enabled });
            if (String(settings.instagram_reels_enabled) === 'false') return res.json({ enabled: false, profile_url: INSTAGRAM_PROFILE_URL, reels: [] });
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 60, 1), 100);
            const rows = (await pool.query(
                `SELECT id, caption, permalink, posted_at, hidden, video_url, thumb IS NOT NULL AS has_thumb FROM instagram_media
                  WHERE hidden = false ORDER BY posted_at DESC NULLS LAST LIMIT $1`, [limit])).rows;
            res.set('Cache-Control', 'public, max-age=300');
            res.json({ enabled: true, profile_url: INSTAGRAM_PROFILE_URL, reels: rows.map(r => reelRow(r, req)) });
        } catch (error) {
            console.error('Error reading reels:', error);
            res.json({ enabled: false, profile_url: INSTAGRAM_PROFILE_URL, reels: [] });
        }
    });

    app.get('/api/instagram/thumb/:id', async (req, res) => {
        try {
            const r = (await pool.query('SELECT thumb, thumb_type FROM instagram_media WHERE id = $1', [req.params.id])).rows[0];
            if (!r || !r.thumb) return res.status(404).end();
            res.set('Content-Type', r.thumb_type || 'image/jpeg');
            res.set('Cache-Control', 'public, max-age=604800, immutable');
            res.set('Access-Control-Allow-Origin', '*');
            res.send(r.thumb);
        } catch (error) {
            res.status(500).end();
        }
    });

    // Admin: every stored reel (hidden ones too), the strip switch and the last sync.
    app.get('/api/admin/instagram', ensureAdmin, async (req, res) => {
        try {
            const settings = await readAppSettings({ instagram_reels_enabled: APP_VERSION_KEYS.instagram_reels_enabled });
            const rows = (await pool.query(
                `SELECT id, caption, permalink, posted_at, hidden, video_url, thumb IS NOT NULL AS has_thumb FROM instagram_media
                  ORDER BY posted_at DESC NULLS LAST`)).rows;
            res.json({
                enabled: String(settings.instagram_reels_enabled) !== 'false',
                token_configured: !!String(process.env.INSTAGRAM_ACCESS_TOKEN || '').trim(),
                profile_url: INSTAGRAM_PROFILE_URL,
                status: instagramStatus,
                reels: rows.map(r => reelRow(r, req)),
            });
        } catch (error) {
            console.error('Error reading Instagram admin view:', error);
            res.status(500).json({ message: 'Server error reading Instagram reels.' });
        }
    });

    app.post('/api/admin/instagram/sync', ensureAdmin, async (req, res) => {
        const st = await syncInstagram();
        res.status(st.ok ? 200 : 502).json(st);
    });

    app.put('/api/admin/instagram/:id', ensureAdmin, async (req, res) => {
        try {
            const r = await pool.query('UPDATE instagram_media SET hidden = $2 WHERE id = $1 RETURNING id', [req.params.id, req.body?.hidden === true]);
            if (!r.rowCount) return res.status(404).json({ message: 'Reel not found.' });
            res.json({ ok: true });
        } catch (error) {
            console.error('Error updating reel:', error);
            res.status(500).json({ message: 'Server error updating the reel.' });
        }
    });

    // --- Notification settings (admin) -----------------------------------
    // The catalogue plus the saved channels, so the admin screen can render
    // every row even before anything has been customised.
    app.get('/api/notification-settings', ensureAdmin, async (req, res) => {
        try {
            const map = await loadNotificationSettings();
            res.json({
                events: NOTIFICATION_EVENTS.map(e => ({
                    ...e,
                    channels: map.get(e.key) || DEFAULT_CHANNELS,
                    defaults: DEFAULT_CHANNELS,
                })),
            });
        } catch (error) {
            console.error('Error reading notification settings:', error);
            res.status(500).json({ message: 'Server error reading notification settings.' });
        }
    });

    app.put('/api/notification-settings', ensureAdmin, async (req, res) => {
        const incoming = Array.isArray(req.body?.events) ? req.body.events : null;
        if (!incoming) return res.status(400).json({ message: 'events must be an array.' });
        const unknown = incoming.map(e => e.key).filter(k => !NOTIFICATION_EVENT_KEYS.has(k));
        if (unknown.length) return res.status(400).json({ message: `Unknown event(s): ${unknown.join(', ')}` });

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            for (const e of incoming) {
                const ch = e.channels || {};
                await client.query(
                    `INSERT INTO notification_settings (event_key, in_app, push, email, updated_at, updated_by)
                     VALUES ($1, $2, $3, $4, NOW(), $5)
                     ON CONFLICT (event_key) DO UPDATE
                       SET in_app = EXCLUDED.in_app, push = EXCLUDED.push, email = EXCLUDED.email,
                           updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
                    [e.key, !!ch.in_app, !!ch.push, !!ch.email, req.session.user?.id || null]
                );
            }
            await client.query('COMMIT');
            clearNotificationSettings();
            res.json({ saved: incoming.length });
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('Error saving notification settings:', error);
            res.status(500).json({ message: 'Server error saving notification settings.' });
        } finally {
            client.release();
        }
    });

    // Whose notifications this session may read. An admin may read anyone's.
    // A family reads the whole household's: messages about a child (attendance,
    // class notes, fees) are addressed to the child, while the parent is the
    // one signed in. Returns null when the requested id is not theirs.
    async function notificationIdsFor(req, requestedId) {
        const me = req.session.user;
        if (String(me.role || '').toLowerCase() === 'admin') return [Number(requestedId)];
        const { memberIds } = await householdFor(req);
        const ids = [...new Set([Number(me.id), ...memberIds.map(Number)])];
        return ids.includes(Number(requestedId)) ? ids : null;
    }

    app.get('/api/notifications/:userId', ensureAuthenticated, async (req, res) => {
        try {
            const ids = await notificationIdsFor(req, req.params.userId);
            if (!ids) return res.status(403).json({ message: 'Not allowed.' });
            const result = await pool.query(
                'SELECT * FROM notifications WHERE user_id = ANY($1::int[]) ORDER BY created_at DESC',
                [ids]
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching notifications:', error);
            res.status(500).json({ message: 'Server error fetching notifications.' });
        }
    });

    app.get('/api/notifications/:userId/unread-count', ensureAuthenticated, async (req, res) => {
        try {
            const ids = await notificationIdsFor(req, req.params.userId);
            if (!ids) return res.status(403).json({ message: 'Not allowed.' });
            const result = await pool.query(
                'SELECT COUNT(*) as count FROM notifications WHERE user_id = ANY($1::int[]) AND is_read = false',
                [ids]
            );
            res.json({ count: parseInt(result.rows[0].count) });
        } catch (error) {
            console.error('Error fetching unread count:', error);
            res.status(500).json({ message: 'Server error fetching unread count.' });
        }
    });

    app.put('/api/notifications/:id/mark-read', ensureAuthenticated, async (req, res) => {
        try {
            const { id } = req.params;
            const me = req.session.user;
            const isAdmin = String(me.role || '').toLowerCase() === 'admin';
            const ids = isAdmin ? null
                : [...new Set([Number(me.id), ...(await householdFor(req)).memberIds.map(Number)])];
            const result = await pool.query(
                isAdmin
                    ? 'UPDATE notifications SET is_read = true WHERE id = $1 RETURNING *'
                    : 'UPDATE notifications SET is_read = true WHERE id = $1 AND user_id = ANY($2::int[]) RETURNING *',
                isAdmin ? [id] : [id, ids]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Notification not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error marking notification as read:', error);
            res.status(500).json({ message: 'Server error updating notification.' });
        }
    });

    // A message an admin writes and sends to chosen people (app: Admin -> Send
    // notification; website: Students/Teachers list -> Send). Admin only: it
    // used to accept any signed-in user, so a family could post into anyone's
    // inbox. Being a deliberate message, it is not subject to the per-event
    // settings. With ?email=1 the family's real address is emailed too.
    app.post('/api/notifications', ensureAdmin, async (req, res) => {
        try {
            const notifications = req.body;
            if (!Array.isArray(notifications)) {
                return res.status(400).json({ message: 'Expected array of notifications' });
            }

            const values = notifications.map((n, i) =>
                `($${i*4+1}, $${i*4+2}, $${i*4+3}, $${i*4+4})`
            ).join(',');

            const validTypes = ['Info', 'Warning', 'Success', 'Error'];
            const params = notifications.flatMap(n => {
                let type = n.type || 'Info';
                if (!validTypes.includes(type)) type = 'Info';
                return [n.user_id, n.title, n.message, type];
            });

            await pool.query(
                `INSERT INTO notifications (user_id, title, message, type) VALUES ${values}`,
                params
            );

            // Send push notifications for each (fire-and-forget)
            for (const n of notifications) {
                sendPushNotification(n.user_id, n.title, n.message);
            }
            if (String(req.query.email || '') === '1') {
                const ids = [...new Set(notifications.map(n => Number(n.user_id)).filter(Boolean))];
                const people = await attachContactEmails((await pool.query(
                    'SELECT id, name, email, parent_id, contact_number FROM users WHERE id = ANY($1::int[]) AND is_deleted = false',
                    [ids])).rows);
                const byId = new Map(people.map(p => [p.id, p]));
                for (const n of notifications) {
                    const p = byId.get(Number(n.user_id));
                    if (p && p.contact_email) sendEmailBackground(p.contact_email, p.name, n.title, n.message, 'essential');
                }
            }

            res.status(201).json({ success: true, message: 'Notifications created' });
        } catch (error) {
            console.error('Error creating notifications:', error);
            res.status(500).json({ message: 'Server error creating notifications.' });
        }
    });

    // --- Grade Management (grade-based fees) ---
    // Grades belong to a course and carry the monthly fee. A student's fee is the
    // sum of the grade fees across the courses they study.
    app.get('/api/grades', async (req, res) => {
        try {
            const { course_id } = req.query;
            const params = [];
            let where = 'WHERE g.is_active = true';
            if (course_id) { params.push(course_id); where += ` AND g.course_id = $${params.length}`; }
            const result = await pool.query(
                `SELECT g.*, c.name AS course_name
                 FROM grades g LEFT JOIN courses c ON g.course_id = c.id
                 ${where} ORDER BY c.name NULLS FIRST, g.name`, params
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching grades:', error);
            res.status(500).json({ message: 'Server error fetching grades.' });
        }
    });

    app.post('/api/grades', ensureAdmin, async (req, res) => {
        try {
            const { course_id, name, monthly_fee, currency } = req.body;
            if (!name) return res.status(400).json({ message: 'Grade name is required.' });
            const result = await pool.query(
                `INSERT INTO grades (course_id, name, monthly_fee, currency) VALUES ($1, $2, $3, $4) RETURNING *`,
                [course_id || null, name, monthly_fee || 0, currency || 'INR']
            );
            res.status(201).json(result.rows[0]);
        } catch (error) {
            console.error('Error creating grade:', error);
            res.status(500).json({ message: 'Server error creating grade.' });
        }
    });

    app.put('/api/grades/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { course_id, name, monthly_fee, currency, is_active } = req.body;
            const result = await pool.query(
                `UPDATE grades SET course_id = $1, name = $2, monthly_fee = $3, currency = $4,
                    is_active = COALESCE($5, is_active), updated_at = NOW() WHERE id = $6 RETURNING *`,
                [course_id || null, name, monthly_fee || 0, currency || 'INR', is_active, id]
            );
            if (result.rows.length === 0) return res.status(404).json({ message: 'Grade not found' });
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating grade:', error);
            res.status(500).json({ message: 'Server error updating grade.' });
        }
    });

    app.delete('/api/grades/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            // Soft-delete so historical invoices/assignments stay intact.
            const result = await pool.query('UPDATE grades SET is_active = false, updated_at = NOW() WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) return res.status(404).json({ message: 'Grade not found' });
            res.json({ message: 'Grade deleted.' });
        } catch (error) {
            console.error('Error deleting grade:', error);
            res.status(500).json({ message: 'Server error deleting grade.' });
        }
    });

    // A student's grade in each course they study (with fee).
    app.get('/api/students/:id/grades', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                `SELECT scg.id, scg.course_id, c.name AS course_name, scg.grade_id,
                        g.name AS grade_name, ${STUDENT_FEE_SQL} AS monthly_fee, ${STUDENT_CURRENCY_SQL} AS currency,
                        -- The batch's own fee (whether or not this student pays it), the
                        -- grade's fee, and which of the two the student is billed.
                        ${RAW_BATCH_FEE_SQL} AS batch_fee, g.monthly_fee AS grade_fee,
                        COALESCE(scg.use_grade_fee, false) AS use_grade_fee,
                        -- The day this course was added for the student (its own start date).
                        to_char(scg.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS started_on,
                        (SELECT sd.discount_percentage FROM student_discounts sd
                         WHERE sd.student_id = scg.student_id AND sd.course_id = scg.course_id AND sd.is_active = TRUE
                         ORDER BY CASE WHEN sd.discount_type = 'batch' THEN 1 ELSE 2 END, sd.discount_percentage DESC
                         LIMIT 1) AS discount_percentage
                 FROM student_course_grades scg LEFT JOIN users su ON su.id = scg.student_id
                 LEFT JOIN courses c ON scg.course_id = c.id
                 LEFT JOIN grades g ON scg.grade_id = g.id
                 WHERE scg.student_id = $1 ORDER BY c.name`, [id]
            );
            const rows = result.rows.map((r) => {
                const fee = Number(r.monthly_fee || 0);
                const pct = r.discount_percentage != null ? Number(r.discount_percentage) : 0;
                return { ...r, discount_percentage: pct, net_amount: pct > 0 ? fee - (fee * pct) / 100 : fee };
            });
            res.json(rows);
        } catch (error) {
            console.error('Error fetching student grades:', error);
            res.status(500).json({ message: 'Server error fetching student grades.' });
        }
    });

    // Assign / update a student's grade for a course (one grade per course).
    app.post('/api/students/:id/grades', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { course_id, grade_id } = req.body;
            if (!course_id || !grade_id) return res.status(400).json({ message: 'course_id and grade_id are required.' });
            const result = await pool.query(
                `INSERT INTO student_course_grades (student_id, course_id, grade_id)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (student_id, course_id)
                 DO UPDATE SET grade_id = EXCLUDED.grade_id, updated_at = NOW()
                 RETURNING *`,
                [id, course_id, grade_id]
            );
            // Keep the student's course list in step: a grade means they take it.
            const c = (await pool.query('SELECT name FROM courses WHERE id = $1', [course_id])).rows[0];
            if (c) {
                const u = (await pool.query('SELECT courses FROM users WHERE id = $1', [id])).rows[0];
                const list = safeJsonArray(u && u.courses);
                if (!list.some(x => String(x).trim().toLowerCase() === String(c.name).trim().toLowerCase())) {
                    await pool.query('UPDATE users SET courses = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify([...list, c.name]), id]);
                }
            }
            // This month's bill follows the new grade; a first grade bills now.
            try { await repriceCourseBillForGrade(Number(id), Number(course_id)); }
            catch (e) { console.error('[Grade change] re-price failed:', e.message); }
            await billStudentNow(Number(id));
            res.status(201).json(result.rows[0]);

            // Notify the student of the enrollment (fire-and-forget).
            (async () => {
                try {
                    const info = await pool.query(
                        `SELECT c.name AS course_name, g.name AS grade_name, g.monthly_fee
                         FROM grades g LEFT JOIN courses c ON c.id = $1 WHERE g.id = $2`,
                        [course_id, grade_id]
                    );
                    const row = info.rows[0] || {};
                    createNotificationForUser(Number(id), 'Enrollment Updated',
                        `You've been enrolled in ${row.course_name || 'a course'} — ${row.grade_name || 'Grade'} (fee INR ${row.monthly_fee || 0}/month).`,
                        'Info');
                } catch (e) { console.error('[Grade assign] notify error:', e.message); }
            })();
        } catch (error) {
            console.error('Error assigning student grade:', error);
            res.status(500).json({ message: 'Server error assigning student grade.' });
        }
    });

    // "Bill by grade instead of the batch fee" for one student's course. This
    // month's unpaid bill follows straight away; paid and earlier bills stay.
    app.put('/api/students/:id/grades/:courseId/fee-basis', ensureAdmin, async (req, res) => {
        try {
            const { id, courseId } = req.params;
            const useGrade = req.body && req.body.use_grade_fee === true;
            const r = await pool.query(
                `UPDATE student_course_grades SET use_grade_fee = $3, updated_at = NOW()
                  WHERE student_id = $1 AND course_id = $2 RETURNING *`, [id, courseId, useGrade]);
            if (!r.rows.length) return res.status(404).json({ message: 'Set a grade for this course first.' });
            try { await repriceCourseBillForGrade(Number(id), Number(courseId)); }
            catch (e) { console.error('[Fee basis] re-price failed:', e.message); }
            console.log(`[Fee basis] student ${id} course ${courseId}: ${useGrade ? 'grade fee' : 'batch fee'} (by ${req.session.user.id})`);
            res.json(r.rows[0]);
        } catch (error) {
            console.error('Error changing fee basis:', error);
            res.status(500).json({ message: 'Server error changing how this course is billed.' });
        }
    });

    app.delete('/api/students/:id/grades/:courseId', ensureAdmin, async (req, res) => {
        try {
            const { id, courseId } = req.params;
            await pool.query('DELETE FROM student_course_grades WHERE student_id = $1 AND course_id = $2', [id, courseId]);
            res.json({ message: 'Student course grade removed.' });
        } catch (error) {
            console.error('Error removing student grade:', error);
            res.status(500).json({ message: 'Server error removing student grade.' });
        }
    });

    // --- Fee Structure API Endpoints ---
    app.get('/api/fee-structures', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM fee_structures ORDER BY created_at DESC');
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching fee structures:', error);
            res.status(500).json({ message: 'Server error fetching fee structures.' });
        }
    });

    app.post('/api/fee-structures', ensureAdmin, async (req, res) => {
        try {
            const { course_id, mode, monthly_fee, quarterly_fee, half_yearly_fee, annual_fee, batch_ids, grade } = req.body;
            const result = await pool.query(
                `INSERT INTO fee_structures (course_id, mode, monthly_fee, quarterly_fee, half_yearly_fee, annual_fee, batch_ids, grade)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
                [course_id, mode, monthly_fee, quarterly_fee, half_yearly_fee, annual_fee, batch_ids || [], grade || null]
            );
            res.status(201).json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'Fee Structure Updated',
                            'Fee structure has been updated. Please check the latest fees.',
                            'Info'
                        );
                    }
                    console.log(`[FeeStructure] Notified ${users.length} users for new fee structure`);
                } catch (e) {
                    console.error('[FeeStructure] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating fee structure:', error);
            res.status(500).json({ message: 'Server error creating fee structure.' });
        }
    });

    app.put('/api/fee-structures/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { course_id, mode, monthly_fee, quarterly_fee, half_yearly_fee, annual_fee, batch_ids, grade } = req.body;
            const result = await pool.query(
                `UPDATE fee_structures SET
                    course_id = $1, mode = $2, monthly_fee = $3, quarterly_fee = $4,
                    half_yearly_fee = $5, annual_fee = $6, batch_ids = $7, grade = $8, updated_at = NOW()
                 WHERE id = $9 RETURNING *`,
                [course_id, mode, monthly_fee, quarterly_fee, half_yearly_fee, annual_fee, batch_ids || [], grade || null, id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Fee structure not found' });
            }
            res.json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'Fee Structure Updated',
                            'Fee structure has been updated. Please check the latest fees.',
                            'Info'
                        );
                    }
                    console.log(`[FeeStructure] Notified ${users.length} users for fee structure update`);
                } catch (e) {
                    console.error('[FeeStructure] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error updating fee structure:', error);
            res.status(500).json({ message: 'Server error updating fee structure.' });
        }
    });

    app.delete('/api/fee-structures/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM fee_structures WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Fee structure not found' });
            }
            res.json({ message: 'Fee structure deleted successfully' });
        } catch (error) {
            console.error('Error deleting fee structure:', error);
            res.status(500).json({ message: 'Server error deleting fee structure.' });
        }
    });

    // Purge ALL legacy fee_structures (the old ₹-per-course amounts). Fees are
    // grade-based now, so these are obsolete. Students/invoices are untouched.
    app.post('/api/admin/purge-fee-structures', ensureSuperAdmin, async (req, res) => {
        try {
            const result = await pool.query('DELETE FROM fee_structures RETURNING id');
            console.log(`[Purge] Deleted ${result.rows.length} legacy fee_structures.`);
            res.json({ message: `Deleted ${result.rows.length} legacy fee structure(s).`, deleted: result.rows.length });
        } catch (error) {
            console.error('Error purging fee structures:', error);
            res.status(500).json({ message: 'Server error purging fee structures.' });
        }
    });

    // Delete only the OLD unpaid invoices (legacy = not grade-based: grade_id IS
    // NULL). Grade-based invoices and any PAID invoice (history) are kept. Use
    // this once to clear pre-grade ₹ invoices, then re-generate from grades.
    app.post('/api/admin/purge-legacy-invoices', ensureSuperAdmin, async (req, res) => {
        try {
            const result = await pool.query(
                `DELETE FROM invoices WHERE LOWER(status) <> 'paid' AND grade_id IS NULL RETURNING id`
            );
            console.log(`[Purge] Deleted ${result.rows.length} legacy unpaid invoices.`);
            res.json({ message: `Deleted ${result.rows.length} old unpaid invoice(s).`, deleted: result.rows.length });
        } catch (error) {
            console.error('Error purging legacy invoices:', error);
            res.status(500).json({ message: 'Server error purging legacy invoices.' });
        }
    });

    // --- Student Discount API Endpoints ---
    // GET all discounts
    app.get('/api/student-discounts', ensureAdmin, async (req, res) => {
        try {
            const { student_id, course_id, batch_id, discount_type } = req.query;
            let query = 'SELECT * FROM student_discounts WHERE is_active = TRUE';
            const params = [];
            let paramIndex = 1;

            if (student_id) {
                query += ` AND student_id = $${paramIndex++}`;
                params.push(student_id);
            }
            if (course_id) {
                query += ` AND course_id = $${paramIndex++}`;
                params.push(course_id);
            }
            if (batch_id) {
                query += ` AND batch_id = $${paramIndex++}`;
                params.push(batch_id);
            }
            if (discount_type) {
                query += ` AND discount_type = $${paramIndex++}`;
                params.push(discount_type);
            }

            query += ' ORDER BY created_at DESC';
            const result = await pool.query(query, params);
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching discounts:', error);
            res.status(500).json({ message: 'Server error fetching discounts.' });
        }
    });

    // POST create discount
    app.post('/api/student-discounts', ensureAdmin, async (req, res) => {
        try {
            const { student_id, discount_type, course_id, batch_id, discount_percentage, reason } = req.body;

            // Validation
            if (!student_id || !discount_type || !course_id || discount_percentage == null) {
                return res.status(400).json({ message: 'Missing required fields' });
            }

            if (discount_type === 'batch' && !batch_id) {
                return res.status(400).json({ message: 'batch_id is required for batch-level discounts' });
            }

            if (discount_type === 'course' && batch_id) {
                return res.status(400).json({ message: 'batch_id should not be provided for course-level discounts' });
            }

            // Deactivate existing discount if any
            await pool.query(
                `UPDATE student_discounts SET is_active = FALSE, updated_at = NOW()
                 WHERE student_id = $1 AND discount_type = $2 AND course_id = $3
                   AND ($4::INTEGER IS NULL OR batch_id = $4) AND is_active = TRUE`,
                [student_id, discount_type, course_id, batch_id || null]
            );

            // Create new discount
            const result = await pool.query(
                `INSERT INTO student_discounts (student_id, discount_type, course_id, batch_id, discount_percentage, reason)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
                [student_id, discount_type, course_id, batch_id || null, discount_percentage, reason]
            );

            // Apply the discount to this student's UNPAID invoices for the course so
            // they immediately show the discounted amount (original struck through).
            try {
                await pool.query(
                    `UPDATE invoices
                     SET original_amount = COALESCE(original_amount, amount),
                         discount_percentage = $3,
                         discount_amount = ROUND(COALESCE(original_amount, amount) * $3 / 100.0, 2),
                         amount = ROUND(COALESCE(original_amount, amount) * (100 - $3) / 100.0, 2),
                         updated_at = NOW()
                     WHERE student_id = $1 AND course_id = $2 AND LOWER(status) <> 'paid'`,
                    [student_id, course_id, discount_percentage]
                );
            } catch (e) { console.error('[Discount] invoice update failed:', e.message); }

            res.status(201).json(result.rows[0]);
        } catch (error) {
            console.error('Error creating discount:', error);
            res.status(500).json({ message: 'Server error creating discount.' });
        }
    });

    // PUT update discount
    app.put('/api/student-discounts/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { discount_percentage, reason, is_active } = req.body;

            const result = await pool.query(
                `UPDATE student_discounts SET
                    discount_percentage = COALESCE($1, discount_percentage),
                    reason = COALESCE($2, reason),
                    is_active = COALESCE($3, is_active),
                    updated_at = NOW()
                 WHERE id = $4 RETURNING *`,
                [discount_percentage, reason, is_active, id]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Discount not found' });
            }

            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating discount:', error);
            res.status(500).json({ message: 'Server error updating discount.' });
        }
    });

    // DELETE discount (soft delete by setting is_active = false)
    app.delete('/api/student-discounts/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'UPDATE student_discounts SET is_active = FALSE, updated_at = NOW() WHERE id = $1 RETURNING id, student_id, course_id',
                [id]
            );

            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Discount not found' });
            }

            // Restore full price on this student's unpaid invoices for the course.
            try {
                const { student_id, course_id } = result.rows[0];
                await pool.query(
                    `UPDATE invoices
                     SET amount = COALESCE(original_amount, amount),
                         discount_percentage = 0, discount_amount = 0, updated_at = NOW()
                     WHERE student_id = $1 AND course_id = $2 AND LOWER(status) <> 'paid'`,
                    [student_id, course_id]
                );
            } catch (e) { console.error('[Discount] invoice restore failed:', e.message); }

            res.json({ message: 'Discount deleted successfully' });
        } catch (error) {
            console.error('Error deleting discount:', error);
            res.status(500).json({ message: 'Server error deleting discount.' });
        }
    });

    // GET student's applicable discount for a course/batch
    app.get('/api/student-discounts/calculate/:student_id', ensureAuthenticated, async (req, res) => {
        try {
            const { student_id } = req.params;
            const { course_id, batch_id } = req.query;

            if (!course_id) {
                return res.status(400).json({ message: 'course_id is required' });
            }

            // Check for batch-level discount first (more specific)
            if (batch_id) {
                const batchDiscount = await pool.query(
                    `SELECT * FROM student_discounts
                     WHERE student_id = $1 AND discount_type = 'batch'
                       AND course_id = $2 AND batch_id = $3 AND is_active = TRUE
                     ORDER BY discount_percentage DESC LIMIT 1`,
                    [student_id, course_id, batch_id]
                );

                if (batchDiscount.rows.length > 0) {
                    return res.json(batchDiscount.rows[0]);
                }
            }

            // Fall back to course-level discount
            const courseDiscount = await pool.query(
                `SELECT * FROM student_discounts
                 WHERE student_id = $1 AND discount_type = 'course'
                   AND course_id = $2 AND is_active = TRUE
                 ORDER BY discount_percentage DESC LIMIT 1`,
                [student_id, course_id]
            );

            if (courseDiscount.rows.length > 0) {
                return res.json(courseDiscount.rows[0]);
            }

            // No discount found
            res.json({ discount_percentage: 0, message: 'No discount applicable' });
        } catch (error) {
            console.error('Error calculating discount:', error);
            res.status(500).json({ message: 'Server error calculating discount.' });
        }
    });

    // ===================== Attendance =====================
    // Teachers mark their own class from their phone; admins can mark or correct
    // any class. Parents see it in the app and get a push when a child is absent
    // or when the academy cancels a class (a cancelled class owes a make-up).

    const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // Today in India. toISOString() is UTC, which until 05:30 IST is yesterday.
    const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const isAdminUser = (req) => String(req.session.user?.role || '').toLowerCase() === 'admin';

    // Batches running on a given date, for the signed-in teacher (or all, for admins).
    const batchesOnDate = async (dateIso, teacherId) => {
        const dayName = WEEKDAY_NAMES[new Date(`${dateIso}T12:00:00`).getDay()];
        const params = [dayName];
        let where = `($1 = ANY(COALESCE(b.days, ARRAY[]::text[])))`;
        if (teacherId) { params.push(Array.isArray(teacherId) ? teacherId : [teacherId]); where += ` AND b.teacher_id = ANY($2::int[])`; }
        const result = await pool.query(
            `SELECT b.*, c.name AS course_name, u.name AS teacher_name
             FROM batches b
             LEFT JOIN courses c ON c.id = b.course_id
             LEFT JOIN users u ON u.id = b.teacher_id
             WHERE ${where}
             ORDER BY b.start_time NULLS LAST, b.batch_name`,
            params
        );
        // A batch can meet at different times on different days (time_slots);
        // use this day's slot, not the batch-wide start/end time. On a school
        // holiday no regular class runs (make-up classes still do).
        const isHoliday = (await holidaysIn(dateIso, dateIso)).has(dateIso);
        const rows = (isHoliday ? [] : result.rows).map(b => {
            let slots = b.time_slots;
            if (typeof slots === 'string') { try { slots = JSON.parse(slots); } catch { slots = []; } }
            const slot = Array.isArray(slots) ? slots.find(s => s && s.day === dayName) : null;
            return slot ? { ...b, start_time: slot.start_time || b.start_time, end_time: slot.end_time || b.end_time } : b;
        });
        // Make-up classes on this date, also on days the batch does not normally meet.
        const mk = (await pool.query(
            `SELECT b.*, c.name AS course_name, u.name AS teacher_name, s.start_time AS mk_start, s.end_time AS mk_end
               FROM class_sessions s JOIN batches b ON b.id = s.batch_id
               LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users u ON u.id = b.teacher_id
              WHERE s.status = 'makeup' AND s.session_date = $1 ${teacherId ? 'AND b.teacher_id = ANY($2::int[])' : ''}`,
            teacherId ? [dateIso, Array.isArray(teacherId) ? teacherId : [teacherId]] : [dateIso])).rows;
        for (const m of mk) {
            const i = rows.findIndex(r => r.id === m.id);
            const row = { ...m, start_time: m.mk_start || m.start_time, end_time: m.mk_end || m.end_time, is_makeup: true };
            if (i >= 0) rows[i] = row; else rows.push(row);
        }
        return rows.sort((a, c) => String(a.start_time || '99').localeCompare(String(c.start_time || '99'))
            || String(a.batch_name).localeCompare(String(c.batch_name), undefined, { numeric: true }));
    };

    const sessionFor = async (batchId, dateIso) => (await pool.query(
        'SELECT * FROM class_sessions WHERE batch_id = $1 AND session_date = $2',
        [batchId, dateIso]
    )).rows[0] || null;

    // Who hears about a student's attendance: the parent if there is one, else the student.
    const notifyAboutStudent = async (studentId, title, message, eventKey = null) => {
        try {
            const contact = await resolveFeeContact(studentId);
            const userId = contact?.userId || studentId;
            // createNotificationForUser already pushes; calling sendPushNotification
            // here as well sent every parent the same alert twice.
            createNotificationForUser(userId, title, message, 'Info', eventKey);
        } catch (e) {
            console.error('[Attendance] notify failed:', e.message);
        }
    };

    // The teacher's day: which of my classes are on today, and are they marked yet?
    app.get('/api/attendance/my-classes', ensureAuthenticated, async (req, res) => {
        try {
            const date = req.query.date || todayIso();
            const teacherIds = isAdminUser(req) && req.query.all === 'true' ? null : await teacherIdsFor(req);
            const batches = await batchesOnDate(date, teacherIds);
            const out = [];
            for (const b of batches) {
                const session = await sessionFor(b.id, date);
                const studentIds = Array.isArray(b.student_ids) ? b.student_ids : [];
                out.push({
                    batch_id: b.id,
                    batch_name: b.batch_name,
                    course_name: b.course_name,
                    teacher_name: b.teacher_name,
                    mode: b.mode,
                    start_time: b.start_time,
                    end_time: b.end_time,
                    student_count: studentIds.length,
                    date,
                    status: session ? session.status : 'not_marked',
                    marked_at: session ? session.marked_at : null,
                    cancel_reason: session ? session.cancel_reason : null,
                    // Students from other batches attending this class as a make-up.
                    makeup_guests: (await pool.query(
                        `SELECT COUNT(*)::int AS n FROM student_makeups WHERE batch_id = $1 AND makeup_date = $2 AND status <> 'cancelled'`,
                        [b.id, date])).rows[0].n,
                });
            }
            res.json(out);
        } catch (error) {
            console.error('Error listing classes to mark:', error);
            res.status(500).json({ message: 'Server error listing your classes.' });
        }
    });

    // The roster for one class, with whatever was marked before.
    app.get('/api/attendance/roster', ensureAuthenticated, async (req, res) => {
        try {
            const { batch_id } = req.query;
            const date = req.query.date || todayIso();
            if (!batch_id) return res.status(400).json({ message: 'batch_id is required.' });
            const batch = (await pool.query(
                `SELECT b.*, c.name AS course_name FROM batches b
                 LEFT JOIN courses c ON c.id = b.course_id WHERE b.id = $1`, [batch_id]
            )).rows[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found' });
            if (!(await teachesBatch(req, batch))) {
                return res.status(403).json({ message: 'This batch belongs to another teacher.' });
            }
            const ids = Array.isArray(batch.student_ids) ? batch.student_ids : [];
            const students = ids.length === 0 ? [] : (await pool.query(
                `SELECT id, name, photo_url FROM users WHERE id = ANY($1) AND is_deleted = false ORDER BY name`,
                [ids]
            )).rows;
            const session = await sessionFor(batch_id, date);
            const marks = session ? (await pool.query(
                'SELECT student_id, status, remark FROM attendance WHERE session_id = $1', [session.id]
            )).rows : [];
            const byStudent = new Map(marks.map(m => [String(m.student_id), m]));
            // Students with approved leave on this day start as "excused".
            const onLeave = new Set(ids.length ? (await pool.query(
                `SELECT user_id FROM leave_requests WHERE kind = 'student' AND status = 'approved' AND user_id = ANY($1::int[])
                    AND from_date <= $2 AND to_date >= $2`, [ids.map(Number), date])).rows.map(r => Number(r.user_id)) : []);
            // Make-up guests: students of other batches attending this class.
            const guests = (await pool.query(
                `SELECT m.id AS makeup_id, m.student_id, to_char(m.missed_date, 'YYYY-MM-DD') AS missed_date,
                        u.name, u.photo_url, mb.batch_name AS missed_batch
                   FROM student_makeups m JOIN users u ON u.id = m.student_id
                   LEFT JOIN batches mb ON mb.id = m.missed_batch_id
                  WHERE m.batch_id = $1 AND m.makeup_date = $2 AND m.status <> 'cancelled' AND u.is_deleted = false
                  ORDER BY u.name`, [batch_id, date])).rows.filter(g => !ids.map(Number).includes(Number(g.student_id)));
            res.json({
                batch: {
                    id: batch.id, batch_name: batch.batch_name, course_name: batch.course_name,
                    mode: batch.mode, start_time: batch.start_time, end_time: batch.end_time,
                },
                date,
                session_status: session ? session.status : 'not_marked',
                cancel_reason: session ? session.cancel_reason : null,
                class_note: session ? session.class_note : null,
                marked_at: session ? session.marked_at : null,
                students: students.map(st => ({
                    id: String(st.id),
                    name: st.name,
                    photo_url: st.photo_url,
                    on_leave: onLeave.has(Number(st.id)),
                    status: byStudent.get(String(st.id))?.status || (onLeave.has(Number(st.id)) ? 'excused' : 'present'),
                    remark: byStudent.get(String(st.id))?.remark || null,
                })).concat(guests.map(g => ({
                    id: String(g.student_id),
                    name: g.name,
                    photo_url: g.photo_url,
                    on_leave: false,
                    // Shown with a make-up mark; counts on the student's own record.
                    makeup: true,
                    makeup_id: g.makeup_id,
                    makeup_for: g.missed_date ? `${g.missed_batch ? g.missed_batch + ' · ' : ''}${g.missed_date}` : (g.missed_batch || null),
                    status: byStudent.get(String(g.student_id))?.status || 'present',
                    remark: byStudent.get(String(g.student_id))?.remark || null,
                }))),
            });
        } catch (error) {
            console.error('Error loading roster:', error);
            res.status(500).json({ message: 'Server error loading the class roster.' });
        }
    });

    // Save attendance for a class. Re-marking the same class updates it.
    app.post('/api/attendance/mark', ensureAuthenticated, async (req, res) => {
        const client = await pool.connect();
        try {
            const { batch_id, entries } = req.body || {};
            const date = req.body?.date || todayIso();
            // What the teacher covered today, shown to parents in the app.
            const classNote = String(req.body?.class_note || '').trim().slice(0, 1000);
            if (!batch_id || !Array.isArray(entries)) {
                return res.status(400).json({ message: 'batch_id and entries are required.' });
            }
            const batch = (await client.query('SELECT * FROM batches WHERE id = $1', [batch_id])).rows[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found' });
            if (!(await teachesBatch(req, batch))) {
                return res.status(403).json({ message: 'This batch belongs to another teacher.' });
            }

            const previousNote = (await client.query(
                'SELECT class_note FROM class_sessions WHERE batch_id = $1 AND session_date = $2',
                [batch_id, date]
            )).rows[0]?.class_note || '';

            await client.query('BEGIN');
            const session = (await client.query(
                `INSERT INTO class_sessions (batch_id, session_date, start_time, end_time, status, teacher_id, marked_by, marked_at, class_note)
                 VALUES ($1, $2, $3, $4, 'held', $5, $6, NOW(), NULLIF($7, ''))
                 ON CONFLICT (batch_id, session_date) DO UPDATE
                   SET status = CASE WHEN class_sessions.status = 'makeup' THEN 'makeup' ELSE 'held' END,
                       cancel_reason = NULL, marked_by = $6, marked_at = NOW(), updated_at = NOW(),
                       -- keep an existing note if this save does not carry one
                       class_note = COALESCE(NULLIF($7, ''), class_sessions.class_note)
                 RETURNING *`,
                [batch_id, date, batch.start_time, batch.end_time, batch.teacher_id, req.session.user.id, classNote]
            )).rows[0];

            const previous = new Map((await client.query(
                'SELECT student_id, status FROM attendance WHERE session_id = $1', [session.id]
            )).rows.map(r => [String(r.student_id), r.status]));

            const newlyAbsent = [];
            for (const entry of entries) {
                const status = ['present', 'absent', 'late', 'excused'].includes(entry.status) ? entry.status : 'present';
                await client.query(
                    `INSERT INTO attendance (session_id, student_id, status, remark, marked_by, marked_at)
                     VALUES ($1, $2, $3, $4, $5, NOW())
                     ON CONFLICT (session_id, student_id) DO UPDATE
                       SET status = $3, remark = $4, marked_by = $5, marked_at = NOW()`,
                    [session.id, entry.student_id, status, entry.remark || null, req.session.user.id]
                );
                if ((status === 'absent' || status === 'late') && previous.get(String(entry.student_id)) !== status) {
                    newlyAbsent.push({ studentId: entry.student_id, status });
                }
            }
            // A make-up guest's mark settles their make-up (attended / missed).
            for (const entry of entries) {
                const st = ['present', 'late'].includes(entry.status) ? 'attended' : 'absent';
                await client.query(
                    `UPDATE student_makeups SET status = $1, updated_at = NOW()
                      WHERE batch_id = $2 AND makeup_date = $3 AND student_id = $4 AND status <> 'cancelled'`,
                    [st, batch_id, date, entry.student_id]);
            }
            // Attendance on a make-up class = the make-up is done: close it.
            if (session.status === 'makeup') {
                await client.query(`UPDATE class_sessions SET closed_at = NOW(), closed_by_name = $1, updated_at = NOW()
                                     WHERE compensated_by = $2 AND closed_at IS NULL`, [req.session.user.name || 'Teacher', session.id]);
            }
            await client.query('COMMIT');

            res.json({ success: true, session_id: session.id, marked: entries.length, notified: newlyAbsent.length });

            // Tell parents only about what changed, so re-saving doesn't spam them.
            const when = new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
            for (const a of newlyAbsent) {
                const student = (await pool.query('SELECT name FROM users WHERE id = $1', [a.studentId])).rows[0];
                const name = student?.name || 'Your child';
                const title = a.status === 'absent' ? 'Marked absent' : 'Marked late';
                await notifyAboutStudent(a.studentId, title,
                    a.status === 'absent'
                        ? `${name} was marked absent for ${batch.batch_name} on ${when}.`
                        : `${name} was marked late for ${batch.batch_name} on ${when}.`,
                    'attendance.absent_late');
            }

            // Today's class note goes to every family in the batch, once: only
            // when the teacher has just written or changed it.
            if (classNote && classNote !== (previousNote || '')) {
                for (const studentId of (batch.student_ids || [])) {
                    await notifyAboutStudent(studentId, `Today's class — ${batch.batch_name}`,
                        classNote, 'attendance.class_note');
                }
            }
        } catch (error) {
            await client.query('ROLLBACK').catch(() => {});
            console.error('Error marking attendance:', error);
            res.status(500).json({ message: 'Server error saving attendance.' });
        } finally {
            client.release();
        }
    });

    // The academy calls a class off: everyone is told, and the class is owed back.
    // Cancelling is the academy's call, not the teacher's: it tells every family
    // and puts the academy on the hook for a make-up. Admin only.
    // Undo a cancellation made by mistake: the session goes back to "not
    // marked" and the make-up is no longer owed. Nothing is sent to families
    // here; the admin tells them if the cancellation notice already went out.
    app.post('/api/attendance/reinstate', ensureAdmin, async (req, res) => {
        try {
            const { session_id } = req.body || {};
            if (!session_id) return res.status(400).json({ message: 'session_id is required.' });
            // A make-up already planned for it goes too — unless it has been held.
            const row = (await pool.query(`SELECT compensated_by FROM class_sessions WHERE id = $1 AND status = 'cancelled'`, [session_id])).rows[0];
            if (row?.compensated_by) {
                const held = (await pool.query('SELECT 1 FROM attendance WHERE session_id = $1 LIMIT 1', [row.compensated_by])).rows.length;
                if (held) return res.status(400).json({ message: 'The make-up for this class has already been held, so the cancellation cannot be undone.' });
                await pool.query('UPDATE class_sessions SET compensated_by = NULL WHERE id = $1', [session_id]);
                await pool.query(`DELETE FROM class_sessions WHERE id = $1 AND status = 'makeup'`, [row.compensated_by]);
            }
            const r = await pool.query(
                `DELETE FROM class_sessions WHERE id = $1 AND status = 'cancelled'
                 RETURNING batch_id, to_char(session_date, 'YYYY-MM-DD') AS session_date`, [session_id]);
            if (r.rows.length === 0) return res.status(404).json({ message: 'No cancelled class with that id.' });
            res.json({ success: true, ...r.rows[0] });
        } catch (error) {
            console.error('Error reinstating class:', error);
            res.status(500).json({ message: 'Server error reinstating the class.' });
        }
    });

    app.post('/api/attendance/cancel', ensureAdmin, async (req, res) => {
        try {
            const { batch_id, reason } = req.body || {};
            const date = req.body?.date || todayIso();
            if (!batch_id) return res.status(400).json({ message: 'batch_id is required.' });
            const batch = (await pool.query('SELECT * FROM batches WHERE id = $1', [batch_id])).rows[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found' });
            if (!(await teachesBatch(req, batch))) {
                return res.status(403).json({ message: 'This batch belongs to another teacher.' });
            }
            // A class that was held (attendance marked) cannot be called off
            // afterwards; nor can a make-up class (move it instead).
            const existing = (await pool.query(
                `SELECT s.status, EXISTS (SELECT 1 FROM attendance a WHERE a.session_id = s.id) AS marked
                   FROM class_sessions s WHERE s.batch_id = $1 AND s.session_date = $2`, [batch_id, date])).rows[0];
            if (existing && (existing.marked || existing.status === 'held')) {
                return res.status(409).json({ message: 'Attendance is already marked for this class, so it cannot be called off.' });
            }
            if (existing && existing.status === 'makeup') {
                return res.status(409).json({ message: 'This is a make-up class. Change its date in Make-up classes instead.' });
            }
            const session = (await pool.query(
                `INSERT INTO class_sessions (batch_id, session_date, start_time, end_time, status, cancel_reason, teacher_id, marked_by, marked_at)
                 VALUES ($1, $2, $3, $4, 'cancelled', $5, $6, $7, NOW())
                 ON CONFLICT (batch_id, session_date) DO UPDATE
                   SET status = 'cancelled', cancel_reason = $5, marked_by = $7, marked_at = NOW(), updated_at = NOW()
                 RETURNING *`,
                [batch_id, date, batch.start_time, batch.end_time, reason || null, batch.teacher_id, req.session.user.id]
            )).rows[0];
            // A cancelled class has no attendance to keep.
            await pool.query('DELETE FROM attendance WHERE session_id = $1', [session.id]);
            res.json({ success: true, session_id: session.id, message: 'Class cancelled. A make-up class is owed.' });

            const when = new Date(`${date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
            for (const studentId of (batch.student_ids || [])) {
                await notifyAboutStudent(studentId, 'Class cancelled',
                    `${batch.batch_name} on ${when} is cancelled${reason ? ` (${reason})` : ''}. ` +
                    `The academy will arrange a make-up class.`, 'attendance.class_off');
            }
            await notifyMakeupStaff(batch, 'Class cancelled — make-up owed',
                `${batch.batch_name} on ${when} is cancelled${reason ? ` (${reason})` : ''}. A make-up class is owed; schedule it under Attendance → Make-up classes.`, req.session.user.id);
        } catch (error) {
            console.error('Error cancelling class:', error);
            res.status(500).json({ message: 'Server error cancelling the class.' });
        }
    });

    // Classes the academy cancelled and has not yet given back (admin).
    app.get('/api/attendance/owed-makeups', ensureAdmin, async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT s.id, s.batch_id, to_char(s.session_date, 'YYYY-MM-DD') AS session_date,
                        s.cancel_reason, b.batch_name, c.name AS course_name,
                        u.name AS teacher_name, COALESCE(array_length(b.student_ids, 1), 0) AS student_count
                 FROM class_sessions s
                 JOIN batches b ON b.id = s.batch_id
                 LEFT JOIN courses c ON c.id = b.course_id
                 LEFT JOIN users u ON u.id = b.teacher_id
                 WHERE s.status = 'cancelled' AND s.compensated_by IS NULL
                 ORDER BY s.session_date DESC`
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error listing owed make-ups:', error);
            res.status(500).json({ message: 'Server error listing make-up classes.' });
        }
    });

    // Make-up helpers: who besides families hears about it, and the list everyone sees.
    const notifyMakeupStaff = async (batch, title, message, exceptUserId) => {
        try {
            if (batch.teacher_id && String(batch.teacher_id) !== String(exceptUserId)) {
                createNotificationForUser(batch.teacher_id, title, message, 'Info', 'attendance.class_off');
            }
            for (const a of await getActiveAdmins()) {
                if (String(a.id) !== String(exceptUserId)) createNotificationForUser(a.id, title, message, 'Info', 'admin');
            }
        } catch (e) { console.error('[Makeup] staff notify failed:', e.message); }
    };
    const niceDay = (iso) => new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    const niceTime = (t) => { if (!t) return ''; const [h, m] = String(t).split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
    const canRunBatch = teachesBatch;

    // School holidays between two dates: Map 'YYYY-MM-DD' -> name.
    const holidaysIn = async (from, to) => new Map((await pool.query(
        `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS d, name FROM holidays WHERE holiday_date BETWEEN $1 AND $2`,
        [from, to])).rows.map(r => [r.d, r.name]));
    // How many classes one session counts as: one per hour, so a two-hour
    // class (e.g. one long day a week) counts as two. 1 h 45 m or more = 2.
    const slotUnits = (start, end) => {
        const m = (t) => { const x = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return x ? Number(x[1]) * 60 + Number(x[2]) : null; };
        const a = m(start), b = m(end);
        if (a == null || b == null || b <= a) return 1;
        return Math.max(1, Math.floor((b - a + 15) / 60));
    };
    // The batch's slot on a weekday (time_slots, else its days + times).
    const slotOnDay = (b, iso) => {
        const wd = WEEKDAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()];
        let t = b.time_slots;
        if (typeof t === 'string') { try { t = JSON.parse(t); } catch { t = []; } }
        if (Array.isArray(t) && t.length) return t.find(x => x && String(x.day || '').slice(0, 3).toLowerCase() === wd.slice(0, 3).toLowerCase()) || null;
        return (Array.isArray(b.days) && b.days.some(d => String(d).slice(0, 3).toLowerCase() === wd.slice(0, 3).toLowerCase()))
            ? { day: wd, start_time: b.start_time, end_time: b.end_time } : null;
    };

    // Schedule (or move) the make-up for a cancelled class: admin or the batch's teacher.
    app.post('/api/attendance/makeup', ensureAuthenticated, async (req, res) => {
        try {
            const { cancelled_session_id, date, start_time, end_time } = req.body || {};
            if (!cancelled_session_id || !/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) {
                return res.status(400).json({ message: 'Choose the make-up date.' });
            }
            const cancelled = (await pool.query(
                `SELECT *, to_char(session_date, 'YYYY-MM-DD') AS session_date
                 FROM class_sessions WHERE id = $1`, [cancelled_session_id])).rows[0];
            if (!cancelled || cancelled.status !== 'cancelled') return res.status(404).json({ message: 'Cancelled class not found.' });
            if (cancelled.closed_at) return res.status(400).json({ message: 'This make-up is already done.' });
            const batch = (await pool.query('SELECT * FROM batches WHERE id = $1', [cancelled.batch_id])).rows[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found' });
            // The academy (admin) sets up the make-up; teachers and families are told.
            if (!isAdminUser(req) && req.session.user.is_super_admin !== true) return res.status(403).json({ message: 'Make-up classes are scheduled by the admin.' });
            if (date < todayIso()) return res.status(400).json({ message: 'The make-up date cannot be in the past.' });
            if (!!start_time !== !!end_time) return res.status(400).json({ message: 'Set both the start and end time, or neither for the usual timing.' });
            if (start_time && String(end_time) <= String(start_time)) return res.status(400).json({ message: 'The end time must be after the start time.' });
            const clash = (await pool.query(`SELECT status FROM class_sessions WHERE batch_id = $1 AND session_date = $2 AND id <> COALESCE($3, 0)`,
                [batch.id, date, cancelled.compensated_by])).rows[0];
            if (clash && clash.status !== 'makeup') return res.status(409).json({ message: 'This batch already has a class recorded on that date. Choose another day.' });

            // Moving it: drop the earlier make-up day if nothing was marked on it.
            let previous = null;
            if (cancelled.compensated_by) {
                previous = (await pool.query(`SELECT id, to_char(session_date, 'YYYY-MM-DD') AS d, start_time FROM class_sessions WHERE id = $1`, [cancelled.compensated_by])).rows[0];
                const marked = previous && (await pool.query('SELECT 1 FROM attendance WHERE session_id = $1 LIMIT 1', [previous.id])).rows.length;
                if (marked) return res.status(400).json({ message: 'Attendance is already marked for this make-up, so it cannot be moved.' });
                if (previous && previous.d !== date) await pool.query('DELETE FROM class_sessions WHERE id = $1', [previous.id]);
            }
            const makeup = (await pool.query(
                `INSERT INTO class_sessions (batch_id, session_date, start_time, end_time, status, makeup_for, teacher_id)
                 VALUES ($1, $2, $3, $4, 'makeup', $5, $6)
                 ON CONFLICT (batch_id, session_date) DO UPDATE
                   SET status = 'makeup', makeup_for = $5, start_time = $3, end_time = $4, reminded_at = NULL, updated_at = NOW()
                 RETURNING *`,
                [batch.id, date, start_time || cancelled.start_time || batch.start_time, end_time || cancelled.end_time || batch.end_time,
                 cancelled.id, batch.teacher_id || null]
            )).rows[0];
            await pool.query('UPDATE class_sessions SET compensated_by = $1, updated_at = NOW() WHERE id = $2', [makeup.id, cancelled.id]);
            res.json({ success: true, makeup_session_id: makeup.id, rescheduled: !!previous });

            const missed = niceDay(cancelled.session_date);
            const at = `${niceDay(date)}${makeup.start_time ? `, ${niceTime(makeup.start_time)}${makeup.end_time ? `–${niceTime(makeup.end_time)}` : ''}` : ''}`;
            const title = previous ? 'Make-up class moved' : 'Make-up class scheduled';
            const text = `The ${batch.batch_name} class cancelled on ${missed} will be held on ${at}.`;
            for (const studentId of (batch.student_ids || [])) await notifyAboutStudent(studentId, title, text, 'attendance.class_off');
            await notifyMakeupStaff(batch, title, text, req.session.user.id);
        } catch (error) {
            console.error('Error scheduling make-up class:', error);
            res.status(500).json({ message: 'Server error scheduling the make-up class.' });
        }
    });

    // Mark a make-up as done (it also closes by itself when attendance is marked for it).
    app.post('/api/makeups/:id/close', ensureAuthenticated, async (req, res) => {
        try {
            const c = (await pool.query(`SELECT * FROM class_sessions WHERE id = $1 AND status = 'cancelled'`, [req.params.id])).rows[0];
            if (!c) return res.status(404).json({ message: 'Make-up not found.' });
            const batch = (await pool.query('SELECT * FROM batches WHERE id = $1', [c.batch_id])).rows[0];
            if (!batch || !(await canRunBatch(req, batch))) return res.status(403).json({ message: 'Only the admin or this batch\'s teacher can close it.' });
            if (!c.compensated_by) return res.status(400).json({ message: 'Schedule the make-up first.' });
            await pool.query(`UPDATE class_sessions SET closed_at = NOW(), closed_by_name = $1, updated_at = NOW() WHERE id = $2`,
                [req.session.user.name || 'Admin', c.id]);
            res.json({ ok: true });
        } catch (error) {
            console.error('Error closing make-up:', error);
            res.status(500).json({ message: 'Server error closing the make-up.' });
        }
    });

    // Adjust one unpaid bill by hand: "On leave" waives it (amount 0, status
    // 'waived'), "Reduce" sets a lower amount. The original amount and the
    // reason are kept, the family is told, and the bill is then paid in full
    // at the new amount like any other (the ledger rule does not change).
    app.post('/api/invoices/:id/adjust', ensureAdmin, async (req, res) => {
        try {
            const id = Number(req.params.id);
            const mode = String(req.body?.mode || '');
            let reason = String(req.body?.reason || '').trim().slice(0, 200);
            const inv = (await pool.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
            if (!inv) return res.status(404).json({ message: 'Bill not found.' });
            if (String(inv.status).toLowerCase() === 'paid') return res.status(409).json({ message: 'This bill is already paid. Reverse the receipt first.' });
            const waiting = (await pool.query(`SELECT 1 FROM invoice_payments WHERE invoice_id = $1 AND status = 'submitted' LIMIT 1`, [id])).rows.length;
            if (waiting) return res.status(409).json({ message: 'A payment screenshot is waiting to be checked for this bill. Check it first.' });
            const inr = String(inv.currency || 'INR').toUpperCase() === 'INR';
            const round = (v) => inr ? Math.round(v) : Math.round(v * 100) / 100;
            const base = inv.original_amount != null ? Number(inv.original_amount)
                : Number(inv.amount || 0) + Number(inv.discount_amount || 0) + Number(inv.adjustment_amount || 0);
            const discount = Number(inv.discount_amount || 0);
            const payable = round(Math.max(0, base - discount));
            let amount, adjustment, status;
            if (mode === 'waive') {
                amount = 0; adjustment = payable; status = 'waived';
                if (!reason) reason = 'On leave';
            } else if (mode === 'reduce') {
                amount = round(Number(req.body?.amount));
                if (!Number.isFinite(amount) || amount < 0 || amount >= payable) {
                    return res.status(400).json({ message: `Enter an amount below the bill amount (${money(payable, inv.currency)}).` });
                }
                if (!reason) return res.status(400).json({ message: 'Give a reason (e.g. "Missed 2 weeks").' });
                adjustment = round(payable - amount);
                status = amount === 0 ? 'waived' : 'pending';
            } else return res.status(400).json({ message: 'Choose "On leave" or "Reduce".' });
            const row = (await pool.query(
                `UPDATE invoices SET amount = $1, original_amount = $2, adjustment_amount = $3, adjustment_reason = $4,
                        adjusted_at = NOW(), adjusted_by_name = $5, status = $6
                  WHERE id = $7 RETURNING *`,
                [amount, base, adjustment, reason, req.session.user.name || 'Admin', status, id])).rows[0];
            res.json(row);
            try {
                const c = await resolveFeeContact(inv.student_id);
                if (c) {
                    const who = (await pool.query('SELECT COALESCE(display_name, name) AS name FROM users WHERE id = $1', [inv.student_id])).rows[0]?.name || 'your child';
                    const text = status === 'waived'
                        ? `${inv.billing_period} fee for ${who} (${inv.course_name}) is waived: ${reason}. Nothing to pay this month.`
                        : `${inv.billing_period} fee for ${who} (${inv.course_name}) is adjusted to ${money(amount, inv.currency)} (was ${money(payable, inv.currency)}): ${reason}.`;
                    createNotificationForUser(c.userId, 'Fee adjusted', text, 'Info', 'fees.invoice_ready');
                }
            } catch (e) { console.error('[Adjust] notify failed:', e.message); }
        } catch (error) {
            console.error('Error adjusting bill:', error);
            res.status(500).json({ message: 'Server error adjusting the bill.' });
        }
    });
    app.delete('/api/invoices/:id/adjust', ensureSuperAdmin, async (req, res) => {
        try {
            const id = Number(req.params.id);
            const inv = (await pool.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
            if (!inv) return res.status(404).json({ message: 'Bill not found.' });
            if (String(inv.status).toLowerCase() === 'paid') return res.status(409).json({ message: 'This bill is paid; reverse the receipt first.' });
            const inr = String(inv.currency || 'INR').toUpperCase() === 'INR';
            const round = (v) => inr ? Math.round(v) : Math.round(v * 100) / 100;
            const base = Number(inv.original_amount != null ? inv.original_amount : inv.amount);
            const amount = round(Math.max(0, base - Number(inv.discount_amount || 0)));
            const row = (await pool.query(
                `UPDATE invoices SET amount = $1, adjustment_amount = NULL, adjustment_reason = NULL, adjusted_at = NULL, adjusted_by_name = NULL,
                        status = 'pending' WHERE id = $2 RETURNING *`, [amount, id])).rows[0];
            res.json(row);
        } catch (error) {
            console.error('Error removing bill adjustment:', error);
            res.status(500).json({ message: 'Server error removing the adjustment.' });
        }
    });

    // Staff activity for a period: one row per admin (the super admin too) —
    // what they did, how much cash they collected, how many screenshots they
    // approved. From the audit log and the payments ledger. Super admin only.
    app.get('/api/admin/audit/summary', ensureSuperAdmin, async (req, res) => {
        try {
            const { date: today } = istNow();
            const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? String(req.query.from) : today.slice(0, 8) + '01';
            const to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? String(req.query.to) : today;
            const range = [`${from}T00:00:00+05:30`, `${to}T23:59:59+05:30`];
            const admins = (await pool.query(
                `SELECT id, COALESCE(display_name, name) AS name, is_super_admin, status FROM users
                  WHERE is_deleted = false AND (LOWER(role) = 'admin' OR is_super_admin = true) ORDER BY is_super_admin DESC, name`)).rows;
            const byAdmin = new Map(admins.map(a => [Number(a.id), {
                actor_id: Number(a.id), actor_name: a.name, super_admin: a.is_super_admin === true, active: String(a.status || 'active').toLowerCase() === 'active',
                actions: {}, total_actions: 0, failed: 0, sign_ins: 0, last_active: null,
                cash_total: 0, cash_receipts: 0, upi_total: 0, upi_receipts: 0,
            }]));
            const ensure = (id, name) => { if (!byAdmin.has(id)) byAdmin.set(id, { actor_id: id, actor_name: name, super_admin: false, active: false, actions: {}, total_actions: 0, failed: 0, sign_ins: 0, last_active: null, cash_total: 0, cash_receipts: 0, upi_total: 0, upi_receipts: 0 }); return byAdmin.get(id); };
            const acts = (await pool.query(
                `SELECT actor_id, MAX(actor_name) AS actor_name, action, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status >= 400)::int AS failed, MAX(at) AS last_at
                   FROM audit_log WHERE actor_id = ANY($1::int[]) AND at BETWEEN $2 AND $3 GROUP BY actor_id, action`, [[...byAdmin.keys()], range[0], range[1]])).rows;
            for (const r of acts) {
                const a = ensure(Number(r.actor_id), r.actor_name);
                if (r.action === 'Signed in') a.sign_ins += r.n - r.failed;
                else { a.actions[r.action] = (a.actions[r.action] || 0) + (r.n - r.failed); a.total_actions += r.n - r.failed; }
                a.failed += r.failed;
                if (!a.last_active || new Date(r.last_at) > new Date(a.last_active)) a.last_active = r.last_at;
            }
            const money = (await pool.query(
                `SELECT collected_by, MAX(collected_by_name) AS name, LOWER(payment_method) AS method, COUNT(DISTINCT receipt_number)::int AS receipts, SUM(amount)::numeric AS total
                   FROM invoice_payments WHERE status = 'approved' AND collected_by IS NOT NULL AND paid_at BETWEEN $1 AND $2
                  GROUP BY collected_by, LOWER(payment_method)`, [range[0], range[1]])).rows;
            for (const m of money) {
                const a = ensure(Number(m.collected_by), m.name || 'Former admin');
                if (m.method === 'cash') { a.cash_total += Number(m.total); a.cash_receipts += m.receipts; }
                else { a.upi_total += Number(m.total); a.upi_receipts += m.receipts; }
            }
            res.json({ from, to, admins: [...byAdmin.values()].sort((x, y) => Number(y.super_admin) - Number(x.super_admin) || (y.total_actions + y.cash_receipts) - (x.total_actions + x.cash_receipts)) });
        } catch (error) {
            console.error('Error building staff activity:', error);
            res.status(500).json({ message: 'Server error building staff activity.' });
        }
    });

    // Audit log, newest first, with simple filters. Super admin only.
    app.get('/api/admin/audit', ensureSuperAdmin, async (req, res) => {
        try {
            const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
            const offset = Math.max(0, Number(req.query.offset) || 0);
            const where = ['true'];
            const params = [];
            if (req.query.q) { params.push(`%${String(req.query.q).trim()}%`); where.push(`(actor_name ILIKE $${params.length} OR action ILIKE $${params.length} OR target ILIKE $${params.length} OR route ILIKE $${params.length})`); }
            if (req.query.actor_id) { params.push(Number(req.query.actor_id)); where.push(`actor_id = $${params.length}`); }
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || ''))) { params.push(String(req.query.from)); where.push(`at >= ($${params.length}::date)::timestamptz - INTERVAL '5 hours 30 minutes'`); }
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || ''))) { params.push(String(req.query.to)); where.push(`at < ($${params.length}::date + 1)::timestamptz - INTERVAL '5 hours 30 minutes'`); }
            if (req.query.failed === '1') where.push('status >= 400');
            params.push(limit); params.push(offset);
            const rows = (await pool.query(
                `SELECT id, at, actor_id, actor_name, actor_role, method, route, action, target, status, ip, client, details
                   FROM audit_log WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params)).rows;
            res.json({ rows, limit, offset });
        } catch (error) {
            console.error('Error reading audit log:', error);
            res.status(500).json({ message: 'Server error reading the audit log.' });
        }
    });

    // Overseas fee list: monthly fee per currency and course (optionally per grade).
    app.get('/api/overseas-fees', ensureAdmin, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT o.id, o.currency, o.course_id, c.name AS course_name, o.grade_id, g.name AS grade_name, o.monthly_fee
                   FROM overseas_fees o LEFT JOIN courses c ON c.id = o.course_id LEFT JOIN grades g ON g.id = o.grade_id
                  ORDER BY o.currency, c.name, g.name NULLS FIRST`)).rows;
            const students = (await pool.query(
                `SELECT billing_currency AS currency, COUNT(*)::int AS students FROM users
                  WHERE is_deleted = false AND COALESCE(billing_currency, 'INR') <> 'INR' GROUP BY billing_currency`)).rows;
            res.json({ rows: rows.map(r => ({ ...r, monthly_fee: Number(r.monthly_fee) })), students, symbols: CURRENCY_SYMBOLS });
        } catch (error) {
            console.error('Error listing overseas fees:', error);
            res.status(500).json({ message: 'Server error listing overseas fees.' });
        }
    });
    app.put('/api/overseas-fees', ensureAdmin, async (req, res) => {
        try {
            const currency = normalizeCurrency(req.body?.currency);
            const courseId = Number(req.body?.course_id);
            const gradeId = req.body?.grade_id ? Number(req.body.grade_id) : null;
            const fee = Number(req.body?.monthly_fee);
            if (!currency || !courseId) return res.status(400).json({ message: 'Currency and course are required.' });
            if (!(fee > 0)) return res.status(400).json({ message: 'Enter the monthly fee.' });
            const row = (await pool.query(
                `INSERT INTO overseas_fees (currency, course_id, grade_id, monthly_fee) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (currency, course_id, COALESCE(grade_id, 0)) DO UPDATE SET monthly_fee = $4, updated_at = NOW()
                 RETURNING *`, [currency, courseId, gradeId, fee])).rows[0];
            res.json({ ...row, monthly_fee: Number(row.monthly_fee) });
        } catch (error) {
            console.error('Error saving overseas fee:', error);
            res.status(500).json({ message: 'Server error saving the overseas fee.' });
        }
    });
    app.delete('/api/overseas-fees/:id', ensureSuperAdmin, async (req, res) => {
        try {
            await pool.query('DELETE FROM overseas_fees WHERE id = $1', [req.params.id]);
            res.json({ ok: true });
        } catch (error) {
            console.error('Error deleting overseas fee:', error);
            res.status(500).json({ message: 'Server error deleting the overseas fee.' });
        }
    });

    // Make-ups as each person sees them: admins all, a teacher their batches, a
    // family their children's batches. state = owed | scheduled | done.
    const makeupRows = async (where, params, extra = '') => (await pool.query(
        `SELECT s.id, s.batch_id, to_char(s.session_date, 'YYYY-MM-DD') AS cancelled_date, s.cancel_reason,
                b.batch_name, c.name AS course_name, t.name AS teacher_name, b.teacher_id, b.student_ids,
                m.id AS makeup_id, to_char(m.session_date, 'YYYY-MM-DD') AS makeup_date, m.start_time, m.end_time,
                s.closed_at, s.closed_by_name,
                CASE WHEN s.closed_at IS NOT NULL THEN 'done' WHEN m.id IS NOT NULL THEN 'scheduled' ELSE 'owed' END AS state
           FROM class_sessions s JOIN batches b ON b.id = s.batch_id
           LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users t ON t.id = b.teacher_id
           LEFT JOIN class_sessions m ON m.id = s.compensated_by
          WHERE s.status = 'cancelled' AND ${where} ${extra}
          ORDER BY (s.closed_at IS NOT NULL), COALESCE(m.session_date, s.session_date), s.id`, params)).rows
        .map(r => ({ ...r, start_time: r.start_time ? String(r.start_time).slice(0, 5) : null, end_time: r.end_time ? String(r.end_time).slice(0, 5) : null,
            students: Array.isArray(r.student_ids) ? r.student_ids.length : 0, student_ids: undefined }));
    app.get('/api/makeups', ensureAuthenticated, async (req, res) => {
        try {
            const open = req.query.state !== 'all';
            const extra = open ? `AND (s.closed_at IS NULL OR s.closed_at > NOW() - INTERVAL '3 days')` : '';
            const me = req.session.user;
            const role = String(me.role || '').toLowerCase();
            let rows;
            if (role === 'admin' || me.is_super_admin) rows = await makeupRows('true', [], extra);
            else {
                const { studentIds } = await householdFor(req);
                rows = await makeupRows(`(b.teacher_id = ANY($1::int[]) OR b.student_ids && $2::int[])`, [await teacherIdsFor(req), studentIds.map(Number)], extra);
            }
            res.json(rows);
        } catch (error) {
            console.error('Error listing make-ups:', error);
            res.status(500).json({ message: 'Server error listing make-up classes.' });
        }
    });

    // On the day of a make-up, remind the families and the teacher once.
    const runMakeupReminders = async () => {
        const today = todayIso();
        const due = (await pool.query(
            `SELECT m.id, m.start_time, m.end_time, b.*, to_char(c.session_date, 'YYYY-MM-DD') AS missed
               FROM class_sessions m JOIN batches b ON b.id = m.batch_id
               LEFT JOIN class_sessions c ON c.compensated_by = m.id
              WHERE m.status = 'makeup' AND m.session_date = $1 AND m.reminded_at IS NULL AND m.marked_at IS NULL`, [today])).rows;
        for (const d of due) {
            await pool.query('UPDATE class_sessions SET reminded_at = NOW() WHERE id = $1', [d.id]);
            const text = `Make-up class today${d.start_time ? ` at ${niceTime(d.start_time)}` : ''}: ${d.batch_name}${d.missed ? ` (for the class cancelled on ${niceDay(d.missed)})` : ''}.`;
            for (const sid of (d.student_ids || [])) await notifyAboutStudent(sid, 'Make-up class today', text, 'attendance.class_off');
            if (d.teacher_id) createNotificationForUser(d.teacher_id, 'Make-up class today', text, 'Info', 'attendance.class_off');
        }
        if (due.length) console.log(`[Makeup] reminded ${due.length} make-up class(es) today`);
    };

    // A student's own record, for the parent/student app. Parents may read their
    // household's students; admins and the batch teacher may read anyone's.
    app.get('/api/attendance/student/:studentId', ensureAuthenticated, async (req, res) => {
        try {
            const { studentId } = req.params;
            const from = req.query.from || new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
            const to = req.query.to || todayIso();
            if (!isAdminUser(req)) {
                const household = await householdFor(req);
                const allowed = household.studentIds.map(String).includes(String(studentId))
                    || String(req.session.user.id) === String(studentId)
                    || (await pool.query(
                        `SELECT 1 FROM batches WHERE teacher_id = ANY($1::int[]) AND $2 = ANY(COALESCE(student_ids, ARRAY[]::int[])) LIMIT 1`,
                        [await teacherIdsFor(req), studentId]
                    )).rows.length > 0;
                if (!allowed) return res.status(403).json({ message: 'Not your student.' });
            }
            // Each class with, for a cancelled one, its make-up (when, and whether
            // it was held); for a make-up class, the cancelled day it gives back.
            const rows = (await pool.query(
                `SELECT to_char(s.session_date, 'YYYY-MM-DD') AS session_date, s.status AS session_status, s.cancel_reason,
                        s.class_note, a.status, a.remark, b.batch_name, c.name AS course_name,
                        to_char(mf.session_date, 'YYYY-MM-DD') AS makeup_for_date,
                        to_char(cb.session_date, 'YYYY-MM-DD') AS makeup_date,
                        to_char(cb.start_time, 'HH24:MI') AS makeup_start, to_char(cb.end_time, 'HH24:MI') AS makeup_end,
                        (s.closed_at IS NOT NULL OR cb.marked_at IS NOT NULL) AS made_up
                        , NOT ($1 = ANY(COALESCE(b.student_ids, ARRAY[]::int[]))) AS guest,
                        s.id AS session_id, s.batch_id, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time
                 FROM class_sessions s
                 JOIN batches b ON b.id = s.batch_id
                 LEFT JOIN courses c ON c.id = b.course_id
                 LEFT JOIN attendance a ON a.session_id = s.id AND a.student_id = $1
                 LEFT JOIN class_sessions mf ON mf.id = s.makeup_for
                 LEFT JOIN class_sessions cb ON cb.id = s.compensated_by
                 WHERE ($1 = ANY(COALESCE(b.student_ids, ARRAY[]::int[])) OR a.id IS NOT NULL)
                   AND s.session_date BETWEEN $2 AND $3
                 ORDER BY s.session_date DESC`,
                [studentId, from, to]
            )).rows;
            // This student's own make-ups (attending another batch's class).
            const studentMakeups = (await pool.query(
                `SELECT m.id, m.status, m.note, m.missed_session_id, to_char(m.missed_date, 'YYYY-MM-DD') AS missed_date,
                        mb.batch_name AS missed_batch, to_char(m.makeup_date, 'YYYY-MM-DD') AS makeup_date,
                        b.batch_name, c.name AS course_name, b.id AS batch_id
                   FROM student_makeups m JOIN batches b ON b.id = m.batch_id
                   LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN batches mb ON mb.id = m.missed_batch_id
                  WHERE m.student_id = $1 AND m.status <> 'cancelled'
                  ORDER BY m.makeup_date DESC LIMIT 50`, [studentId])).rows;
            const batchById = new Map((await pool.query('SELECT * FROM batches WHERE id = ANY($1::int[])',
                [[...new Set(rows.map(r => Number(r.batch_id)).concat(studentMakeups.map(m => Number(m.batch_id))))]])).rows.map(b => [Number(b.id), b]));
            for (const m of studentMakeups) {
                const slot = batchById.get(Number(m.batch_id)) ? slotOnDay(batchById.get(Number(m.batch_id)), m.makeup_date) : null;
                m.start_time = slot ? hhmm(slot.start_time) : null; m.end_time = slot ? hhmm(slot.end_time) : null;
            }
            // Each record: how many classes it counts as, and its own make-up.
            for (const r of rows) {
                const b = batchById.get(Number(r.batch_id));
                const slot = b ? slotOnDay(b, r.session_date) : null;
                r.units = r.session_status === 'makeup' ? slotUnits(r.start_time, r.end_time) : slotUnits(slot?.start_time, slot?.end_time);
                const mk = studentMakeups.find(m => Number(m.missed_session_id) === Number(r.session_id));
                r.student_makeup = mk ? { id: mk.id, date: mk.makeup_date, batch_name: mk.batch_name, status: mk.status } : null;
                if (r.guest) { const g = studentMakeups.find(m => Number(m.batch_id) === Number(r.batch_id) && m.makeup_date === r.session_date); r.makeup_for_student = g ? (g.missed_date || null) : null; }
                delete r.session_id; delete r.start_time; delete r.end_time;
            }
            // This month: classes expected from the timetable (holidays left
            // out, a two-hour class = 2) against classes attended, make-ups included.
            const monthFrom = `${todayIso().slice(0, 7)}-01`;
            const monthTo = toDateStr(new Date(Number(monthFrom.slice(0, 4)), Number(monthFrom.slice(5, 7)), 0));
            const ownBatches = (await pool.query(`SELECT * FROM batches WHERE $1 = ANY(COALESCE(student_ids, ARRAY[]::int[]))`, [studentId])).rows;
            const hol = await holidaysIn(monthFrom, monthTo);
            let expected = 0;
            for (let d = monthFrom; d <= monthTo; d = isoAddDays(d, 1)) {
                if (hol.has(d)) continue;
                for (const b of ownBatches) { const sl = slotOnDay(b, d); if (sl) expected += slotUnits(sl.start_time, sl.end_time); }
            }
            const inMonth = rows.filter(r => r.session_date >= monthFrom && r.session_date <= monthTo && r.session_status !== 'cancelled');
            const units = (list) => list.reduce((n, r) => n + (r.units || 1), 0);
            const monthCounts = {
                from: monthFrom, to: monthTo, expected,
                attended: units(inMonth.filter(r => r.status === 'present' || r.status === 'late')),
                absent: units(inMonth.filter(r => r.status === 'absent')),
                makeups_attended: inMonth.filter(r => r.guest && (r.status === 'present' || r.status === 'late')).length,
            };
            monthCounts.remaining = Math.max(0, expected - monthCounts.attended - monthCounts.absent);
            // Make-ups still to come for this student's batches (owed or scheduled).
            const makeups = await makeupRows(
                `s.batch_id IN (SELECT id FROM batches WHERE $1 = ANY(COALESCE(student_ids, ARRAY[]::int[]))) AND s.closed_at IS NULL`,
                [studentId]);
            const held = rows.filter(r => r.session_status !== 'cancelled' && r.status);
            const present = held.filter(r => r.status === 'present').length;
            const late = held.filter(r => r.status === 'late').length;
            // Late still counts as having attended, but is shown separately.
            const attended = present + late;
            res.json({
                from, to,
                summary: {
                    classes: held.length,
                    present,
                    absent: held.filter(r => r.status === 'absent').length,
                    late,
                    cancelled: rows.filter(r => r.session_status === 'cancelled').length,
                    made_up: rows.filter(r => r.session_status === 'cancelled' && r.made_up).length,
                    makeups_pending: makeups.length,
                    percentage: held.length ? Math.round((attended / held.length) * 100) : null,
                    // Class counts (a two-hour class counts as 2).
                    class_units: held.reduce((n, r) => n + (r.units || 1), 0),
                    attended_units: held.filter(r => r.status === 'present' || r.status === 'late').reduce((n, r) => n + (r.units || 1), 0),
                },
                month: monthCounts,
                records: rows,
                makeups,
                student_makeups: studentMakeups,
            });
        } catch (error) {
            console.error('Error loading student attendance:', error);
            res.status(500).json({ message: 'Server error loading attendance.' });
        }
    });

    // ===================== Holidays =====================
    // School-wide days off. Everyone signed in can read them (families see the
    // list); the admin adds, edits or removes them at any time, even on the day.
    app.get('/api/holidays', ensureAuthenticated, async (req, res) => {
        try {
            const all = req.query.all === '1' && isAdminUser(req);
            const today = todayIso();
            const rows = (await pool.query(
                `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS date, name, note FROM holidays
                  WHERE ${all ? 'true' : 'holiday_date >= $1::date - 7'} ORDER BY holiday_date`, all ? [] : [today])).rows;
            res.json(rows);
        } catch (error) {
            console.error('Error listing holidays:', error);
            res.status(500).json({ message: 'Server error listing holidays.' });
        }
    });
    const tellFamiliesHoliday = async (title, text) => {
        try {
            const ids = (await pool.query(`SELECT id FROM users WHERE LOWER(TRIM(role)) = 'student' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')`)).rows.map(r => r.id);
            const told = new Set();
            for (const sid of ids) {
                const c = await resolveFeeContact(sid);
                const uid = c?.userId || sid;
                if (told.has(uid)) continue;
                told.add(uid);
                createNotificationForUser(uid, title, text, 'Info', 'content.holiday');
            }
            for (const t of (await pool.query(`SELECT id FROM users WHERE LOWER(TRIM(role)) = 'teacher' AND is_deleted = false`)).rows) {
                if (!told.has(t.id)) createNotificationForUser(t.id, title, text, 'Info', 'content.holiday');
            }
        } catch (e) { console.error('[Holiday] notify failed:', e.message); }
    };
    const saveHoliday = async (req, res, id) => {
        const date = String(req.body?.date || '');
        const name = String(req.body?.name || '').trim().slice(0, 120);
        const note = String(req.body?.note || '').trim().slice(0, 300) || null;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ message: 'Choose the date.' });
        if (!name) return res.status(400).json({ message: 'Give the holiday a name, e.g. Deepavali.' });
        try {
            const row = id
                ? (await pool.query(`UPDATE holidays SET holiday_date = $1, name = $2, note = $3, updated_at = NOW() WHERE id = $4
                                      RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS date, name, note`, [date, name, note, id])).rows[0]
                : (await pool.query(`INSERT INTO holidays (holiday_date, name, note, created_by) VALUES ($1, $2, $3, $4)
                                      RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS date, name, note`, [date, name, note, req.session.user.id])).rows[0];
            if (!row) return res.status(404).json({ message: 'Holiday not found.' });
            res.json(row);
            // Families and teachers are told when it is soon (within 60 days), unless switched off.
            if (req.body?.notify !== false && date >= todayIso() && date <= isoAddDays(todayIso(), 60)) {
                await tellFamiliesHoliday(id ? 'Holiday updated' : 'Holiday',
                    `${name}: the academy is closed on ${niceDay(date)}${note ? ` (${note})` : ''}. There are no classes that day.`);
            }
        } catch (error) {
            if (error.code === '23505') return res.status(409).json({ message: 'There is already a holiday on that date.' });
            console.error('Error saving holiday:', error);
            res.status(500).json({ message: 'Server error saving the holiday.' });
        }
    };
    app.post('/api/holidays', ensureAdmin, (req, res) => saveHoliday(req, res, null));
    app.put('/api/holidays/:id', ensureAdmin, (req, res) => saveHoliday(req, res, Number(req.params.id)));
    app.delete('/api/holidays/:id', ensureAdmin, async (req, res) => {
        try {
            const r = await pool.query('DELETE FROM holidays WHERE id = $1 RETURNING id', [req.params.id]);
            if (!r.rowCount) return res.status(404).json({ message: 'Holiday not found.' });
            res.json({ ok: true });
        } catch (error) {
            console.error('Error deleting holiday:', error);
            res.status(500).json({ message: 'Server error deleting the holiday.' });
        }
    });

    // ===================== Student make-ups =====================
    // A student who was absent attends a class of any batch on a later day.
    // The admin arranges it; the student shows on that batch's roster with a
    // make-up mark, and the class counts on the student's own record.
    const studentMakeupRows = async (where, params) => (await pool.query(
        `SELECT m.id, m.student_id, COALESCE(u.display_name, u.name) AS student_name, u.user_id,
                m.status, m.note, m.created_by_name, m.missed_session_id,
                to_char(m.missed_date, 'YYYY-MM-DD') AS missed_date, mb.batch_name AS missed_batch,
                m.batch_id, b.batch_name, c.name AS course_name, t.name AS teacher_name,
                to_char(m.makeup_date, 'YYYY-MM-DD') AS makeup_date
           FROM student_makeups m JOIN users u ON u.id = m.student_id
           JOIN batches b ON b.id = m.batch_id LEFT JOIN courses c ON c.id = b.course_id
           LEFT JOIN users t ON t.id = b.teacher_id LEFT JOIN batches mb ON mb.id = m.missed_batch_id
          WHERE ${where} ORDER BY m.makeup_date, b.batch_name`, params)).rows;
    const withSlotTimes = async (rows) => {
        const ids = [...new Set(rows.map(r => Number(r.batch_id)))];
        const byId = new Map(ids.length ? (await pool.query('SELECT * FROM batches WHERE id = ANY($1::int[])', [ids])).rows.map(b => [Number(b.id), b]) : []);
        return rows.map(r => { const sl = byId.get(Number(r.batch_id)) ? slotOnDay(byId.get(Number(r.batch_id)), r.makeup_date) : null;
            return { ...r, start_time: sl ? hhmm(sl.start_time) : null, end_time: sl ? hhmm(sl.end_time) : null }; });
    };

    app.get('/api/student-makeups', ensureAdmin, async (req, res) => {
        try {
            const open = req.query.state !== 'all';
            const rows = await studentMakeupRows(open ? `m.status = 'scheduled' AND m.makeup_date >= $1::date - 1` : `m.status <> 'cancelled' AND m.makeup_date >= $1::date - 60`, [todayIso()]);
            res.json(await withSlotTimes(rows));
        } catch (error) {
            console.error('Error listing student make-ups:', error);
            res.status(500).json({ message: 'Server error listing make-ups.' });
        }
    });

    // Recent absences with no make-up yet: who to arrange one for.
    app.get('/api/student-makeups/absences', ensureAdmin, async (req, res) => {
        try {
            const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
            const rows = (await pool.query(
                `SELECT a.student_id, COALESCE(u.display_name, u.name) AS student_name, u.user_id, u.contact_number AS phone,
                        s.id AS session_id, to_char(s.session_date, 'YYYY-MM-DD') AS date, s.batch_id, b.batch_name, c.name AS course_name, b.course_id
                   FROM attendance a JOIN class_sessions s ON s.id = a.session_id JOIN batches b ON b.id = s.batch_id
                   JOIN users u ON u.id = a.student_id LEFT JOIN courses c ON c.id = b.course_id
                  WHERE a.status = 'absent' AND s.status <> 'cancelled' AND s.session_date >= $1::date - $2::int
                    AND u.is_deleted = false
                    AND NOT EXISTS (SELECT 1 FROM student_makeups m WHERE m.missed_session_id = s.id AND m.student_id = a.student_id AND m.status <> 'cancelled')
                  ORDER BY s.session_date DESC, student_name`, [todayIso(), days])).rows;
            res.json(rows);
        } catch (error) {
            console.error('Error listing absences:', error);
            res.status(500).json({ message: 'Server error listing absences.' });
        }
    });

    // Classes a student could join as a make-up: every batch's class in the
    // coming days (same course first), not on holidays or cancelled days.
    // Classes a student (or several, arranged together) could join as a
    // make-up: every batch's class in the coming weeks, same course first.
    // Left out: holidays, cancelled days, the students' own batches, classes
    // clashing with their own class times that day, and full batches.
    app.get('/api/student-makeups/options', ensureAdmin, async (req, res) => {
        try {
            const ids = String(req.query.student_ids || req.query.student_id || '').split(',').map(Number).filter(Boolean);
            const days = Math.min(42, Math.max(1, Number(req.query.days) || 21));
            const courseId = req.query.course_id ? Number(req.query.course_id) : null;
            const teacherId = req.query.teacher_id ? Number(req.query.teacher_id) : null;
            const { date: today, time } = istNow();
            const until = isoAddDays(today, days);
            const batches = await batchRowsWhere('true', []);
            const hol = await holidaysIn(today, until);
            const cancelled = new Set((await pool.query(
                `SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS d FROM class_sessions WHERE status = 'cancelled' AND session_date BETWEEN $1 AND $2`,
                [today, until])).rows.map(r => `${r.batch_id}:${r.d}`));
            const guests = new Map((await pool.query(
                `SELECT batch_id, to_char(makeup_date, 'YYYY-MM-DD') AS d, COUNT(*)::int AS n FROM student_makeups
                  WHERE status <> 'cancelled' AND makeup_date BETWEEN $1 AND $2 GROUP BY 1, 2`, [today, until])).rows.map(r => [`${r.batch_id}:${r.d}`, r.n]));
            // Classes any of these students is already booked into as a make-up.
            const booked = new Set(ids.length ? (await pool.query(
                `SELECT batch_id, to_char(makeup_date, 'YYYY-MM-DD') AS d FROM student_makeups
                  WHERE status <> 'cancelled' AND student_id = ANY($1::int[]) AND makeup_date BETWEEN $2 AND $3`,
                [ids, today, until])).rows.map(r => `${r.batch_id}:${r.d}`) : []);
            // The students' own batches (to skip them and to avoid clashes).
            const own = batches.filter(b => (Array.isArray(b.student_ids) ? b.student_ids.map(Number) : []).some(x => ids.includes(x)));
            const mins = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
            const out = [];
            for (let i = 0; i <= days; i++) {
                const d = isoAddDays(today, i);
                if (hol.has(d)) continue;
                const busy = own.map(b => slotOnDay(b, d)).filter(Boolean).map(sl => [mins(sl.start_time), mins(sl.end_time)]);
                for (const b of batches) {
                    const sl = slotOnDay(b, d);
                    if (!sl || cancelled.has(`${b.id}:${d}`) || booked.has(`${b.id}:${d}`)) continue;
                    const end = hhmm(sl.end_time || sl.start_time);
                    if (i === 0 && end && end <= time) continue;
                    const members = Array.isArray(b.student_ids) ? b.student_ids.map(Number) : [];
                    if (ids.some(x => members.includes(x))) continue; // their own class
                    const a = mins(sl.start_time), z = mins(sl.end_time);
                    if (a != null && z != null && busy.some(([s0, e0]) => s0 != null && e0 != null && a < e0 && s0 < z)) continue; // clashes with their own class
                    const extra = guests.get(`${b.id}:${d}`) || 0;
                    const max = Number(b.max_students) || 0;
                    if (max && members.length + extra + ids.length > max) continue; // full
                    out.push({ batch_id: Number(b.id), batch_name: b.batch_name, course_id: b.course_id ? Number(b.course_id) : null, course_name: b.course_name || null,
                        teacher_id: b.teacher_id ? Number(b.teacher_id) : null, teacher_name: b.teacher_name || null, mode: b.mode || null,
                        date: d, day: isoWeekday(d), start_time: hhmm(sl.start_time), end_time: hhmm(sl.end_time),
                        students: members.length, makeup_guests: extra,
                        same_course: courseId ? Number(b.course_id) === courseId : false,
                        same_teacher: teacherId ? Number(b.teacher_id) === teacherId : false });
                }
            }
            out.sort((a, c) => Number(c.same_course) - Number(a.same_course) || a.date.localeCompare(c.date) || a.start_time.localeCompare(c.start_time));
            res.json(out);
        } catch (error) {
            console.error('Error listing make-up options:', error);
            res.status(500).json({ message: 'Server error listing classes.' });
        }
    });

    // Who owes make-ups, one row per student with every missed class still
    // to be made up (absent, not cancelled, no make-up arranged), most first.
    app.get('/api/student-makeups/owed', ensureAdmin, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT a.student_id, COALESCE(u.display_name, u.name) AS student_name, u.user_id, u.contact_number AS phone,
                        s.id AS session_id, to_char(s.session_date, 'YYYY-MM-DD') AS date, s.batch_id, b.batch_name,
                        b.course_id, c.name AS course_name, b.teacher_id, t.name AS teacher_name
                   FROM attendance a JOIN class_sessions s ON s.id = a.session_id JOIN batches b ON b.id = s.batch_id
                   JOIN users u ON u.id = a.student_id LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users t ON t.id = b.teacher_id
                  WHERE a.status = 'absent' AND s.status <> 'cancelled' AND u.is_deleted = false
                    AND NOT EXISTS (SELECT 1 FROM student_makeups m WHERE m.missed_session_id = s.id AND m.student_id = a.student_id AND m.status <> 'cancelled')
                  ORDER BY s.session_date`)).rows;
            const arranged = new Map((await pool.query(
                `SELECT student_id, COUNT(*)::int AS n FROM student_makeups WHERE status = 'scheduled' GROUP BY student_id`)).rows.map(r => [Number(r.student_id), r.n]));
            const by = new Map();
            for (const r of rows) {
                const k = Number(r.student_id);
                if (!by.has(k)) by.set(k, { student_id: k, student_name: r.student_name, user_id: r.user_id, phone: r.phone, missed: [], courses: new Set(), batches: new Set() });
                const g = by.get(k);
                g.missed.push({ session_id: Number(r.session_id), date: r.date, batch_id: Number(r.batch_id), batch_name: r.batch_name,
                    course_id: r.course_id ? Number(r.course_id) : null, course_name: r.course_name, teacher_id: r.teacher_id ? Number(r.teacher_id) : null, teacher_name: r.teacher_name });
                if (r.course_name) g.courses.add(r.course_name);
                g.batches.add(r.batch_name);
            }
            const out = [...by.values()].map(g => ({ ...g, courses: [...g.courses], batches: [...g.batches], missed_count: g.missed.length, arranged_count: arranged.get(g.student_id) || 0 }))
                .sort((x, y) => y.missed_count - x.missed_count || String(x.student_name).localeCompare(String(y.student_name)));
            res.json(out);
        } catch (error) {
            console.error('Error listing owed make-ups:', error);
            res.status(500).json({ message: 'Server error listing make-ups owed.' });
        }
    });

    // Arrange several make-ups at once — one student's missed classes, or one
    // class for several students. Each family gets ONE message listing its
    // dates; each teacher one message per batch and day.
    app.post('/api/student-makeups/bulk', ensureAdmin, async (req, res) => {
        try {
            const items = Array.isArray(req.body?.items) ? req.body.items : [];
            const note = String(req.body?.note || '').trim().slice(0, 300) || null;
            if (!items.length) return res.status(400).json({ message: 'Choose at least one class.' });
            const today = todayIso();
            const done = [], failed = [];
            for (const it of items) {
                const studentId = Number(it.student_id), batchId = Number(it.batch_id), date = String(it.date || '');
                const missedSessionId = it.missed_session_id ? Number(it.missed_session_id) : null;
                const label = `${it.student_name || 'Student'} on ${date}`;
                if (!studentId || !batchId || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) { failed.push({ ...it, message: `${label}: invalid date or class.` }); continue; }
                const batch = (await batchRowsWhere('b.id = $1', [batchId]))[0];
                const sl = batch ? slotOnDay(batch, date) : null;
                if (!batch || !sl) { failed.push({ ...it, message: `${label}: that batch has no class that day.` }); continue; }
                let missed = { date: it.missed_date || null, batch_id: null };
                if (missedSessionId) {
                    const ms = (await pool.query(`SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS d FROM class_sessions WHERE id = $1`, [missedSessionId])).rows[0];
                    if (ms) missed = { date: ms.d, batch_id: Number(ms.batch_id) };
                }
                try {
                    const row = (await pool.query(
                        `INSERT INTO student_makeups (student_id, missed_session_id, missed_date, missed_batch_id, batch_id, makeup_date, note, created_by, created_by_name)
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
                        [studentId, missedSessionId, missed.date, missed.batch_id, batchId, date, note, req.session.user.id, req.session.user.name || 'Admin'])).rows[0];
                    done.push({ id: row.id, student_id: studentId, batch, date, slot: sl, missed_date: missed.date });
                } catch (e) {
                    failed.push({ ...it, message: e.code === '23505' ? `${label}: already arranged in that class.` : `${label}: could not be saved.` });
                }
            }
            res.json({ ok: done.length > 0, arranged: done.length, failed });
            // One message per family, listing every make-up arranged now.
            const byStudent = new Map();
            for (const d of done) { if (!byStudent.has(d.student_id)) byStudent.set(d.student_id, []); byStudent.get(d.student_id).push(d); }
            for (const [sid, list] of byStudent) {
                const name = (await pool.query(`SELECT COALESCE(display_name, name) AS n FROM users WHERE id = $1`, [sid])).rows[0]?.n || 'Your child';
                const lines = list.sort((a, b) => a.date.localeCompare(b.date)).map(d =>
                    `${niceDay(d.date)}${d.slot.start_time ? `, ${niceTime(d.slot.start_time)}` : ''} with ${d.batch.batch_name}${d.missed_date ? ` (for ${niceDay(d.missed_date)})` : ''}`);
                await notifyAboutStudent(sid, list.length > 1 ? `${list.length} make-up classes arranged` : 'Make-up class arranged',
                    `${name}: ${lines.join('; ')}.`, 'attendance.class_off');
            }
            // One message per teacher, batch and day.
            const byClass = new Map();
            for (const d of done) { const k = `${d.batch.id}:${d.date}`; if (!byClass.has(k)) byClass.set(k, []); byClass.get(k).push(d); }
            for (const list of byClass.values()) {
                const b = list[0].batch;
                if (!b.teacher_id) continue;
                const names = [];
                for (const d of list) names.push((await pool.query(`SELECT COALESCE(display_name, name) AS n FROM users WHERE id = $1`, [d.student_id])).rows[0]?.n || 'A student');
                createNotificationForUser(b.teacher_id, 'Make-up students in your class',
                    `${names.join(', ')} ${names.length > 1 ? 'join' : 'joins'} ${b.batch_name} on ${niceDay(list[0].date)} as a make-up. They are on your attendance list with a make-up mark.`, 'Info', 'attendance.class_off');
            }
        } catch (error) {
            console.error('Error arranging make-ups:', error);
            if (!res.headersSent) res.status(500).json({ message: 'Server error arranging the make-ups.' });
        }
    });

    app.post('/api/student-makeups', ensureAdmin, async (req, res) => {
        try {
            const studentId = Number(req.body?.student_id);
            const batchId = Number(req.body?.batch_id);
            const date = String(req.body?.date || '');
            const missedSessionId = req.body?.missed_session_id ? Number(req.body.missed_session_id) : null;
            const note = String(req.body?.note || '').trim().slice(0, 300) || null;
            if (!studentId || !batchId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ message: 'Choose the student, the class and the date.' });
            if (date < todayIso()) return res.status(400).json({ message: 'The make-up date cannot be in the past.' });
            const student = (await pool.query(`SELECT id, COALESCE(display_name, name) AS name FROM users WHERE id = $1 AND is_deleted = false`, [studentId])).rows[0];
            if (!student) return res.status(404).json({ message: 'Student not found.' });
            const batch = (await batchRowsWhere('b.id = $1', [batchId]))[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found.' });
            const sl = slotOnDay(batch, date);
            const mk = (await pool.query(`SELECT status FROM class_sessions WHERE batch_id = $1 AND session_date = $2`, [batchId, date])).rows[0];
            if (!sl && !(mk && mk.status === 'makeup')) return res.status(400).json({ message: `${batch.batch_name} has no class on ${niceDay(date)}. Choose a day it meets.` });
            if (mk && mk.status === 'cancelled') return res.status(400).json({ message: `${batch.batch_name} on ${niceDay(date)} is cancelled. Choose another class.` });
            if ((await holidaysIn(date, date)).has(date)) return res.status(400).json({ message: 'That day is a school holiday.' });
            let missed = { date: req.body?.missed_date || null, batch_id: null };
            if (missedSessionId) {
                const ms = (await pool.query(`SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS d FROM class_sessions WHERE id = $1`, [missedSessionId])).rows[0];
                if (ms) missed = { date: ms.d, batch_id: Number(ms.batch_id) };
            }
            const row = (await pool.query(
                `INSERT INTO student_makeups (student_id, missed_session_id, missed_date, missed_batch_id, batch_id, makeup_date, note, created_by, created_by_name)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
                [studentId, missedSessionId, missed.date, missed.batch_id, batchId, date, note, req.session.user.id, req.session.user.name || 'Admin'])).rows[0];
            res.json({ ok: true, id: row.id });
            const at = `${niceDay(date)}${sl?.start_time ? `, ${niceTime(sl.start_time)}${sl.end_time ? `–${niceTime(sl.end_time)}` : ''}` : ''}`;
            await notifyAboutStudent(studentId, 'Make-up class arranged',
                `${student.name} can attend a make-up class with ${batch.batch_name} on ${at}${missed.date ? ` (for the class missed on ${niceDay(missed.date)})` : ''}.`,
                'attendance.class_off');
            if (batch.teacher_id) createNotificationForUser(batch.teacher_id, 'Make-up student in your class',
                `${student.name} joins ${batch.batch_name} on ${at} as a make-up. They are on your attendance list with a make-up mark.`, 'Info', 'attendance.class_off');
        } catch (error) {
            if (error.code === '23505') return res.status(409).json({ message: 'This student already has a make-up in that class on that day.' });
            console.error('Error arranging student make-up:', error);
            res.status(500).json({ message: 'Server error arranging the make-up.' });
        }
    });

    app.delete('/api/student-makeups/:id', ensureAdmin, async (req, res) => {
        try {
            const r = await pool.query(`UPDATE student_makeups SET status = 'cancelled', updated_at = NOW() WHERE id = $1 AND status = 'scheduled' RETURNING id`, [req.params.id]);
            if (!r.rowCount) return res.status(409).json({ message: 'Only a make-up that has not happened yet can be cancelled.' });
            res.json({ ok: true });
        } catch (error) {
            console.error('Error cancelling student make-up:', error);
            res.status(500).json({ message: 'Server error cancelling the make-up.' });
        }
    });

    // ===================== Attendance by day =====================
    // Every class on a day with its present / absent / late / excused counts
    // and the names behind each (make-up guests flagged). Optional mode filter.
    app.get('/api/attendance/day', ensureAdmin, async (req, res) => {
        try {
            const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : todayIso();
            const mode = String(req.query.mode || '').toLowerCase();
            const holiday = (await holidaysIn(date, date)).get(date) || null;
            let batches = await batchesOnDate(date, null);
            if (mode === 'online') batches = batches.filter(b => String(b.mode || '').toLowerCase() === 'online');
            if (mode === 'offline') batches = batches.filter(b => String(b.mode || '').toLowerCase() !== 'online');
            const classes = [];
            const totals = { classes: 0, marked: 0, not_marked: 0, cancelled: 0, present: 0, absent: 0, late: 0, excused: 0, makeup: 0 };
            for (const b of batches) {
                const session = await sessionFor(b.id, date);
                const members = Array.isArray(b.student_ids) ? b.student_ids.map(Number) : [];
                const marks = session ? (await pool.query(
                    `SELECT a.student_id, a.status, COALESCE(u.display_name, u.name) AS name
                       FROM attendance a JOIN users u ON u.id = a.student_id WHERE a.session_id = $1 ORDER BY name`, [session.id])).rows : [];
                const guests = new Set((await pool.query(
                    `SELECT student_id FROM student_makeups WHERE batch_id = $1 AND makeup_date = $2 AND status <> 'cancelled'`, [b.id, date])).rows.map(r => Number(r.student_id)));
                const names = { present: [], absent: [], late: [], excused: [] };
                for (const m of marks) if (names[m.status]) names[m.status].push({ id: Number(m.student_id), name: m.name, makeup: guests.has(Number(m.student_id)) && !members.includes(Number(m.student_id)) });
                const state = session && session.status === 'cancelled' ? 'cancelled' : (session && session.marked_at ? 'marked' : 'not_marked');
                const c = { batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name || null, teacher_name: b.teacher_name || null,
                    mode: b.mode || null, start_time: hhmm(b.start_time), end_time: hhmm(b.end_time), is_makeup_class: !!b.is_makeup,
                    students: members.length, makeup_guests: [...guests].filter(id => !members.includes(id)).length, state,
                    cancel_reason: session && session.status === 'cancelled' ? (session.cancel_reason || null) : null,
                    counts: { present: names.present.length, absent: names.absent.length, late: names.late.length, excused: names.excused.length },
                    names };
                totals.classes++; totals[state]++;
                for (const k of ['present', 'absent', 'late', 'excused']) totals[k] += names[k].length;
                totals.makeup += c.makeup_guests;
                classes.push(c);
            }
            res.json({ date, holiday, totals, classes });
        } catch (error) {
            console.error('Error building attendance day:', error);
            res.status(500).json({ message: 'Server error loading attendance for the day.' });
        }
    });

    // Monthly summary for a batch (admin): one row per student.
    // Attendance report for one batch or every batch, for a calendar month
    // (month=YYYY-MM) or any range (from, to). Excused (approved leave) is
    // shown but counts as neither present nor absent in the percentage.
    const attendanceReportFor = async (batch, from, to) => {
        const sessions = (await pool.query(
            `SELECT id, batch_id, status, cancel_reason, makeup_for, compensated_by,
                    to_char(session_date, 'YYYY-MM-DD') AS session_date
             FROM class_sessions
             WHERE batch_id = $1 AND session_date BETWEEN $2 AND $3
             ORDER BY class_sessions.session_date`,
            [batch.id, from, to]
        )).rows;
        const ids = Array.isArray(batch.student_ids) ? batch.student_ids : [];
        const students = ids.length === 0 ? [] : (await pool.query(
            'SELECT id, COALESCE(display_name, name) AS name FROM users WHERE id = ANY($1) AND is_deleted = false ORDER BY name', [ids]
        )).rows;
        const marks = sessions.length === 0 ? [] : (await pool.query(
            'SELECT session_id, student_id, status FROM attendance WHERE session_id = ANY($1)',
            [sessions.map(s => s.id)]
        )).rows;
        const held = sessions.filter(s => s.status !== 'cancelled');
        return {
            batch_id: Number(batch.id), batch_name: batch.batch_name, course_name: batch.course_name || null, teacher_name: batch.teacher_name || null,
            sessions: sessions.map(s => ({ id: s.id, date: s.session_date, status: s.status, cancel_reason: s.cancel_reason })),
            students: students.map(st => {
                const mine = marks.filter(m => String(m.student_id) === String(st.id) && held.some(h => h.id === m.session_id));
                const present = mine.filter(m => m.status === 'present').length;
                const late = mine.filter(m => m.status === 'late').length;
                const absent = mine.filter(m => m.status === 'absent').length;
                const excused = mine.filter(m => m.status === 'excused').length;
                const counted = present + late + absent;
                return {
                    id: String(st.id), name: st.name, present, absent, late, excused,
                    // Late counts as attended; excused (leave) is left out.
                    percentage: counted ? Math.round(((present + late) / counted) * 100) : null,
                    classes: counted,
                    marks: mine.map(m => ({ session_id: m.session_id, status: m.status })),
                };
            }),
        };
    };
    app.get('/api/attendance/report', ensureAdmin, async (req, res) => {
        try {
            const { batch_id, month } = req.query; // month = YYYY-MM, or from/to = YYYY-MM-DD
            let from, to;
            if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || ''))) {
                from = String(req.query.from); to = String(req.query.to);
                if (to < from) return res.status(400).json({ message: 'The end date is before the start date.' });
            } else if (/^\d{4}-\d{2}$/.test(String(month || ''))) {
                from = `${month}-01`;
                const d0 = new Date(`${from}T12:00:00`);
                to = toDateStr(new Date(d0.getFullYear(), d0.getMonth() + 1, 0)); // last day of that month, local
            } else return res.status(400).json({ message: 'Choose a month or a date range.' });
            if (!batch_id) return res.status(400).json({ message: 'Choose a batch, or all batches.' });
            if (String(batch_id) === 'all') {
                const batches = await batchRowsWhere('true', []);
                const reports = [];
                for (const b of batches) reports.push(await attendanceReportFor(b, from, to));
                return res.json({ month: month || null, from, to, batches: reports.filter(r => r.sessions.length || r.students.length) });
            }
            const batch = (await batchRowsWhere('b.id = $1', [batch_id]))[0];
            if (!batch) return res.status(404).json({ message: 'Batch not found.' });
            const r = await attendanceReportFor(batch, from, to);
            res.json({ month: month || null, from, to, ...r });
        } catch (error) {
            console.error('Error building attendance report:', error);
            res.status(500).json({ message: 'Server error building the attendance report.' });
        }
    });

    // --- Home dashboards (families and teachers) ---------------------------
    // India date/time now, and helpers to walk a batch's weekly slots.
    const istNow = () => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
            day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
        return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
    };
    const isoAddDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const isoWeekday = (iso) => WEEKDAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()];
    const batchSlots = (b) => {
        let t = b.time_slots;
        if (typeof t === 'string') { try { t = JSON.parse(t); } catch { t = []; } }
        if (Array.isArray(t) && t.length) return t.filter(x => x && x.day);
        return (Array.isArray(b.days) ? b.days : []).map(day => ({ day, start_time: b.start_time, end_time: b.end_time }));
    };
    const hhmm = (t) => (t ? String(t).slice(0, 5) : '');
    // Classes of these batches from now over the next `days` days (cancelled ones flagged).
    const upcomingClasses = async (batches, days = 7) => {
        const { date: today, time } = istNow();
        const ids = batches.map(b => Number(b.id));
        // Cancelled days, with the reason given (families see it on the home screen).
        const cancelled = ids.length ? new Map((await pool.query(
            `SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS d, cancel_reason FROM class_sessions
              WHERE batch_id = ANY($1::int[]) AND status = 'cancelled' AND session_date BETWEEN $2 AND $3`,
            [ids, today, isoAddDays(today, days)])).rows.map(r => [`${r.batch_id}:${r.d}`, r.cancel_reason || ''])) : new Map();
        const out = [];
        const holidays = await holidaysIn(today, isoAddDays(today, days));
        for (let i = 0; i <= days; i++) {
            const date = isoAddDays(today, i);
            const wd = isoWeekday(date);
            if (holidays.has(date)) continue; // school holiday: no class
            for (const b of batches) for (const sl of batchSlots(b).filter(x => x.day === wd)) {
                const start = hhmm(sl.start_time), end = hhmm(sl.end_time);
                if (i === 0 && (end || start) && (end || start) <= time) continue; // already over
                out.push({ date, day: wd, start_time: start, end_time: end, batch_id: Number(b.id), batch_name: b.batch_name,
                    course_name: b.course_name || null, teacher_name: b.teacher_name || null, mode: b.mode || null,
                    studio: b.studio || null, location_name: b.location_name || null,
                    cancelled: cancelled.has(`${b.id}:${date}`), cancel_reason: cancelled.get(`${b.id}:${date}`) || null,
                    when: i === 0 ? 'today' : i === 1 ? 'tomorrow' : wd });
            }
        }
        // Make-up classes in the window (they may fall on days the batch does not normally meet).
        if (ids.length) {
            const mk = (await pool.query(
                `SELECT s.batch_id, to_char(s.session_date, 'YYYY-MM-DD') AS d, s.start_time, s.end_time,
                        to_char(c.session_date, 'YYYY-MM-DD') AS for_date
                   FROM class_sessions s LEFT JOIN class_sessions c ON c.compensated_by = s.id
                  WHERE s.status = 'makeup' AND s.batch_id = ANY($1::int[]) AND s.marked_at IS NULL AND s.session_date BETWEEN $2 AND $3`,
                [ids, today, isoAddDays(today, days)])).rows;
            for (const m of mk) {
                const b = batches.find(x => Number(x.id) === Number(m.batch_id));
                const start = hhmm(m.start_time), end = hhmm(m.end_time);
                if (m.d === today && (end || start) && (end || start) <= time) continue;
                const i = out.findIndex(o => o.batch_id === Number(m.batch_id) && o.date === m.d);
                const row = { date: m.d, day: isoWeekday(m.d), start_time: start, end_time: end, batch_id: Number(m.batch_id), batch_name: b.batch_name,
                    course_name: b.course_name || null, teacher_name: b.teacher_name || null, mode: b.mode || null, studio: b.studio || null,
                    location_name: b.location_name || null, cancelled: false, is_makeup: true, makeup_for: m.for_date,
                    when: m.d === today ? 'today' : m.d === isoAddDays(today, 1) ? 'tomorrow' : isoWeekday(m.d) };
                if (i >= 0) out[i] = row; else out.push(row);
            }
        }
        return out.sort((a, c) => a.date.localeCompare(c.date) || a.start_time.localeCompare(c.start_time));
    };
    const batchRowsWhere = async (where, params) => (await pool.query(
        `SELECT b.*, c.name AS course_name, t.name AS teacher_name, l.name AS location_name
           FROM batches b LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users t ON t.id = b.teacher_id
           LEFT JOIN locations l ON l.id = b.location_id WHERE ${where} ORDER BY b.batch_name`, params)).rows;
    const birthdayWithin = (dobIso, today, days = 7) => {
        if (!dobIso) return null;
        for (let i = 0; i < days; i++) {
            const d = isoAddDays(today, i);
            if (d.slice(5) === String(dobIso).slice(5, 10)) return { date: d, in_days: i, turns: Number(d.slice(0, 4)) - Number(String(dobIso).slice(0, 4)) };
        }
        return null;
    };

    // Attendance overview for any period: classes expected from the batch
    // timetable vs held / cancelled / not marked, attendance %, and the same
    // per teacher, per batch and per student (the ones below the threshold).
    // Excused marks (approved leave) count as neither present nor absent.
    app.get('/api/attendance/overview', ensureAdmin, async (req, res) => {
        try {
            const { date: today, time: nowTime } = istNow();
            const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from || '')) ? String(req.query.from) : today.slice(0, 8) + '01';
            let to = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.to || '')) ? String(req.query.to) : today;
            if (to < from) to = from;
            const spanDays = Math.round((new Date(`${to}T12:00:00`) - new Date(`${from}T12:00:00`)) / 86400000) + 1;
            if (spanDays > 400) return res.status(400).json({ message: 'Choose a period of up to a year.' });
            const threshold = Math.min(100, Math.max(1, Number(req.query.threshold) || 75));
            const courseId = req.query.course_id ? Number(req.query.course_id) : null;
            const locationId = req.query.location_id ? Number(req.query.location_id) : null;
            const teacherId = req.query.teacher_id ? Number(req.query.teacher_id) : null;

            let batches = await batchRowsWhere('true', []);
            if (courseId) batches = batches.filter(b => Number(b.course_id) === courseId);
            if (locationId) batches = batches.filter(b => Number(b.location_id) === locationId);
            if (teacherId) batches = batches.filter(b => Number(b.teacher_id) === teacherId);
            const ids = batches.map(b => Number(b.id));
            const sessions = ids.length ? (await pool.query(
                `SELECT id, batch_id, to_char(session_date, 'YYYY-MM-DD') AS date, status, marked_at, cancel_reason, makeup_for, closed_at,
                        to_char(marked_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS marked_on
                   FROM class_sessions WHERE batch_id = ANY($1::int[]) AND session_date BETWEEN $2 AND $3`, [ids, from, to])).rows : [];
            const sessByKey = new Map(sessions.map(s => [`${s.batch_id}:${s.date}`, s]));
            const marks = sessions.length ? (await pool.query(
                `SELECT a.session_id, a.student_id, a.status FROM attendance a WHERE a.session_id = ANY($1::int[])`,
                [sessions.map(s => Number(s.id))])).rows : [];
            const marksBySession = new Map();
            for (const m of marks) { if (!marksBySession.has(m.session_id)) marksBySession.set(m.session_id, []); marksBySession.get(m.session_id).push(m); }

            // Expected classes: every weekday slot of each batch inside the period
            // (plus make-up days), each matched with its session if one exists.
            const classes = [];
            const overviewHolidays = await holidaysIn(from, to);
            for (const b of batches) {
                const slotDays = new Set(batchSlots(b).map(sl => String(sl.day || '').slice(0, 3).toLowerCase()));
                for (let i = 0; i < spanDays; i++) {
                    const d = isoAddDays(from, i);
                    const wd = isoWeekday(d).slice(0, 3).toLowerCase();
                    const sess = sessByKey.get(`${b.id}:${d}`);
                    if (overviewHolidays.has(d) && !(sess && sess.status === 'makeup')) continue;
                    if (!slotDays.has(wd) && !(sess && sess.status === 'makeup')) continue;
                    const slot = batchSlots(b).find(sl => String(sl.day || '').slice(0, 3).toLowerCase() === wd);
                    const end = hhmm(slot?.end_time) || hhmm(slot?.start_time);
                    const over = d < today || (d === today && end && end <= nowTime);
                    let state;
                    if (sess && sess.status === 'cancelled') state = 'cancelled';
                    else if (sess && sess.marked_at) state = 'held';
                    else if (over) state = 'not_marked';
                    else state = 'upcoming';
                    classes.push({ batch: b, date: d, state, session: sess, on_time: sess && sess.marked_at ? sess.marked_on === d : null });
                }
            }
            const studentIds = [...new Set(batches.flatMap(b => (Array.isArray(b.student_ids) ? b.student_ids : []).map(Number)))];
            const studentRows = studentIds.length ? (await pool.query(
                `SELECT id, COALESCE(display_name, name) AS name, user_id, contact_number AS phone, father_name AS parent_name FROM users
                  WHERE id = ANY($1::int[]) AND is_deleted = false`, [studentIds])).rows : [];
            const studentById = new Map(studentRows.map(r => [Number(r.id), r]));

            // Per-batch tallies from the held classes' marks.
            const tally = () => ({ scheduled: 0, held: 0, cancelled: 0, not_marked: 0, upcoming: 0, marked_on_time: 0, present: 0, late: 0, absent: 0, excused: 0 });
            const add = (t, c) => {
                if (c.state !== 'upcoming') t.scheduled++;
                t[c.state]++;
                if (c.state === 'held') {
                    if (c.on_time) t.marked_on_time++;
                    for (const m of marksBySession.get(c.session.id) || []) { if (t[m.status] !== undefined) t[m.status]++; }
                }
            };
            const pct = (t) => { const d = t.present + t.late + t.absent; return d ? Math.round(((t.present + t.late) / d) * 100) : null; };
            const finish = (t) => ({ ...t, attendance_pct: pct(t), marked_on_time_pct: t.held ? Math.round((t.marked_on_time / t.held) * 100) : null });

            const total = tally();
            const byBatch = new Map(), byTeacher = new Map();
            for (const c of classes) {
                add(total, c);
                const bk = Number(c.batch.id);
                if (!byBatch.has(bk)) byBatch.set(bk, { batch_id: bk, batch_name: c.batch.batch_name, course_name: c.batch.course_name, teacher_id: c.batch.teacher_id ? Number(c.batch.teacher_id) : null, teacher_name: c.batch.teacher_name, location_name: c.batch.location_name, students: Array.isArray(c.batch.student_ids) ? c.batch.student_ids.length : 0, ...tally() });
                add(byBatch.get(bk), c);
                const tk = c.batch.teacher_id ? Number(c.batch.teacher_id) : 0;
                if (!byTeacher.has(tk)) byTeacher.set(tk, { teacher_id: tk || null, teacher_name: c.batch.teacher_name || 'No teacher', batches: new Set(), students: new Set(), ...tally() });
                const tt = byTeacher.get(tk); tt.batches.add(bk); for (const sid of (c.batch.student_ids || [])) tt.students.add(Number(sid));
                add(tt, c);
            }
            // Per student: across every held class of their batches in the period.
            const perStudent = new Map();
            for (const c of classes) {
                if (c.state !== 'held') continue;
                for (const m of marksBySession.get(c.session.id) || []) {
                    const sid = Number(m.student_id);
                    if (!perStudent.has(sid)) perStudent.set(sid, { student_id: sid, present: 0, late: 0, absent: 0, excused: 0, batches: new Set(), teachers: new Set(), recent: [] });
                    const ps = perStudent.get(sid);
                    if (ps[m.status] !== undefined) ps[m.status]++;
                    ps.batches.add(c.batch.batch_name); if (c.batch.teacher_name) ps.teachers.add(c.batch.teacher_name);
                    ps.recent.push({ date: c.date, status: m.status });
                }
            }
            const students = [...perStudent.values()].map(ps => {
                const u = studentById.get(ps.student_id) || {};
                const classes = ps.present + ps.late + ps.absent;
                const p = classes ? Math.round(((ps.present + ps.late) / classes) * 100) : null;
                const seq = ps.recent.sort((a, b) => b.date.localeCompare(a.date)).map(r => r.status);
                let inRow = 0; for (const st of seq) { if (st === 'absent') inRow++; else if (st === 'excused') continue; else break; }
                return { student_id: ps.student_id, name: u.name || `#${ps.student_id}`, user_id: u.user_id || null, phone: u.phone || null, parent_name: u.parent_name || null,
                    batches: [...ps.batches].join(', '), teachers: [...ps.teachers].join(', '), classes, attended: ps.present + ps.late, absent: ps.absent, late: ps.late, excused: ps.excused, percentage: p, missed_in_a_row: inRow };
            }).filter(x => x.classes > 0);
            const low = students.filter(x => x.percentage != null && x.percentage < threshold).sort((a, b) => a.percentage - b.percentage);

            const makeupsOwed = (await pool.query(`SELECT batch_id, COUNT(*)::int AS n FROM class_sessions WHERE status = 'cancelled' AND closed_at IS NULL GROUP BY batch_id`)).rows;
            const owedByBatch = new Map(makeupsOwed.map(r => [Number(r.batch_id), r.n]));
            const teachers = [...byTeacher.values()].map(t => {
                const lowCount = low.filter(x => students.some(s => s.student_id === x.student_id) && [...t.students].includes(x.student_id)).length;
                return { ...finish(t), batches: t.batches.size, students: t.students.size, low_students: lowCount, makeups_owed: [...t.batches].reduce((n, bk) => n + (owedByBatch.get(bk) || 0), 0) };
            }).sort((a, b) => (a.attendance_pct ?? 101) - (b.attendance_pct ?? 101) || String(a.teacher_name).localeCompare(String(b.teacher_name)));
            const batchList = [...byBatch.values()].map(b => ({ ...finish(b), makeups_owed: owedByBatch.get(b.batch_id) || 0 }))
                .sort((a, b) => String(a.batch_name).localeCompare(String(b.batch_name), undefined, { numeric: true }));
            res.json({
                from, to, threshold, today,
                totals: finish(total),
                teachers, batches: batchList, students: students.sort((a, b) => (a.percentage ?? 101) - (b.percentage ?? 101)), low,
                teacher_options: [...new Map(batches.filter(b => b.teacher_id).map(b => [Number(b.teacher_id), { id: Number(b.teacher_id), name: b.teacher_name }])).values()].sort((a, b) => String(a.name).localeCompare(String(b.name))),
            });
        } catch (error) {
            console.error('Error building attendance overview:', error);
            res.status(500).json({ message: 'Server error building the overview.' });
        }
    });

    // The academy's weekly timetable from the batch allocations: one block per
    // batch per weekday slot, with the teacher, studio and student count, and
    // the clashes (a teacher in two batches at once; a studio double-booked).
    app.get('/api/admin/timetable', ensureAdmin, async (req, res) => {
        try {
            const batches = await batchRowsWhere('true', []);
            const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
            const dayName = (d) => { const x = String(d || '').trim().toLowerCase(); return DAY_ORDER.find(n => n.toLowerCase().startsWith(x.slice(0, 3))) || null; };
            const mins = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
            const blocks = [];
            for (const b of batches) {
                for (const sl of batchSlots(b)) {
                    const day = dayName(sl.day);
                    if (!day) continue;
                    blocks.push({
                        batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name || null,
                        teacher_id: b.teacher_id ? Number(b.teacher_id) : null, teacher_name: b.teacher_name || null,
                        location_id: b.location_id ? Number(b.location_id) : null, location_name: b.location_name || null,
                        studio: b.studio || null, mode: b.mode || null, day, day_index: DAY_ORDER.indexOf(day),
                        start_time: hhmm(sl.start_time), end_time: hhmm(sl.end_time),
                        students: Array.isArray(b.student_ids) ? b.student_ids.length : 0,
                    });
                }
            }
            blocks.sort((a, b) => a.day_index - b.day_index || (mins(a.start_time) || 0) - (mins(b.start_time) || 0) || a.batch_name.localeCompare(b.batch_name));
            // Clashes: same day, overlapping times, same teacher or same studio.
            const clashes = [];
            const overlap = (a, b) => { const as = mins(a.start_time), ae = mins(a.end_time), bs = mins(b.start_time), be = mins(b.end_time);
                return as != null && ae != null && bs != null && be != null && as < be && bs < ae; };
            for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
                const a = blocks[i], b = blocks[j];
                if (a.day !== b.day || a.batch_id === b.batch_id || !overlap(a, b)) continue;
                if (a.teacher_id && a.teacher_id === b.teacher_id) clashes.push({ type: 'teacher', who: a.teacher_name, day: a.day, a, b });
                if (a.studio && a.location_id === b.location_id && String(a.studio).trim().toLowerCase() === String(b.studio).trim().toLowerCase()
                    && String(a.mode || '').toLowerCase() !== 'online' && String(b.mode || '').toLowerCase() !== 'online') {
                    clashes.push({ type: 'studio', who: [a.location_name, a.studio].filter(Boolean).join(' · '), day: a.day, a, b });
                }
            }
            const clashKeys = new Set(clashes.flatMap(c => [`${c.a.batch_id}:${c.a.day}:${c.a.start_time}`, `${c.b.batch_id}:${c.b.day}:${c.b.start_time}`]));
            for (const bl of blocks) bl.clash = clashKeys.has(`${bl.batch_id}:${bl.day}:${bl.start_time}`);
            const uniq = (list, key) => [...new Map(list.filter(x => x[key]).map(x => [x[key], x])).values()];
            res.json({
                days: DAY_ORDER,
                blocks,
                clashes,
                teachers: uniq(blocks.map(b => ({ id: b.teacher_id, name: b.teacher_name })), 'id').sort((a, b) => String(a.name).localeCompare(String(b.name))),
                locations: uniq(blocks.map(b => ({ id: b.location_id, name: b.location_name })), 'id').sort((a, b) => String(a.name).localeCompare(String(b.name))),
                unscheduled: batches.filter(b => !batchSlots(b).some(sl => dayName(sl.day))).map(b => ({ batch_id: Number(b.id), batch_name: b.batch_name, teacher_name: b.teacher_name || null })),
            });
        } catch (error) {
            console.error('Error building timetable:', error);
            res.status(500).json({ message: 'Server error building the timetable.' });
        }
    });

    // Family home: per child — next class, this week, attendance, the last
    // class note, birthday — plus exams, events and notices for the family.
    app.get('/api/home/summary', ensureAuthenticated, async (req, res) => {
        try {
            const { date: today, time } = istNow();
            const { studentIds, nameById } = await householdFor(req);
            const monthStart = `${today.slice(0, 7)}-01`;
            const students = [];
            for (const sid of studentIds.map(Number)) {
                const batches = await batchRowsWhere(`$1 = ANY(COALESCE(b.student_ids, ARRAY[]::int[]))`, [sid]);
                const week = await upcomingClasses(batches, 7);
                // This child's own make-ups in another batch, in the week ahead.
                for (const m of (await pool.query(
                    `SELECT m.batch_id, to_char(m.makeup_date, 'YYYY-MM-DD') AS d, to_char(m.missed_date, 'YYYY-MM-DD') AS for_date
                       FROM student_makeups m WHERE m.student_id = $1 AND m.status = 'scheduled' AND m.makeup_date BETWEEN $2 AND $3`,
                    [sid, today, isoAddDays(today, 7)])).rows) {
                    const b = (await batchRowsWhere('b.id = $1', [m.batch_id]))[0];
                    const sl = b ? slotOnDay(b, m.d) : null;
                    if (!b || !sl) continue;
                    if (m.d === today && hhmm(sl.end_time || sl.start_time) && hhmm(sl.end_time || sl.start_time) <= time) continue;
                    week.push({ date: m.d, day: isoWeekday(m.d), start_time: hhmm(sl.start_time), end_time: hhmm(sl.end_time), batch_id: Number(b.id),
                        batch_name: b.batch_name, course_name: b.course_name || null, teacher_name: b.teacher_name || null, mode: b.mode || null,
                        studio: b.studio || null, location_name: b.location_name || null, cancelled: false, is_makeup: true, makeup_for: m.for_date,
                        when: m.d === today ? 'today' : m.d === isoAddDays(today, 1) ? 'tomorrow' : isoWeekday(m.d) });
                }
                week.sort((a, c) => a.date.localeCompare(c.date) || String(a.start_time).localeCompare(String(c.start_time)));
                const att = (await pool.query(
                    `SELECT to_char(s.session_date, 'YYYY-MM-DD') AS date, a.status, b.batch_name
                       FROM attendance a JOIN class_sessions s ON s.id = a.session_id JOIN batches b ON b.id = s.batch_id
                      WHERE a.student_id = $1 AND s.status <> 'cancelled' AND s.session_date >= $2::date - 90
                      ORDER BY s.session_date DESC`, [sid, today])).rows;
                const rate = (rows) => {
                    const ok = rows.filter(r => r.status === 'present' || r.status === 'late').length;
                    return { classes: rows.length, attended: ok, percentage: rows.length ? Math.round((ok / rows.length) * 100) : null };
                };
                const note = batches.length ? (await pool.query(
                    `SELECT to_char(s.session_date, 'YYYY-MM-DD') AS date, s.class_note AS note, b.batch_name,
                            (SELECT a.status FROM attendance a WHERE a.session_id = s.id AND a.student_id = $2) AS status
                       FROM class_sessions s JOIN batches b ON b.id = s.batch_id
                      WHERE s.batch_id = ANY($1::int[]) AND COALESCE(TRIM(s.class_note), '') <> ''
                      ORDER BY s.session_date DESC LIMIT 1`, [batches.map(b => Number(b.id)), sid])).rows[0] || null : null;
                const u = (await pool.query(`SELECT to_char(dob, 'YYYY-MM-DD') AS dob, courses FROM users WHERE id = $1`, [sid])).rows[0] || {};
                students.push({
                    id: sid, name: nameById[sid] || 'Student',
                    courses: safeJsonArray(u.courses),
                    batches: batches.map(b => ({ id: Number(b.id), name: b.batch_name, course_name: b.course_name, teacher_name: b.teacher_name,
                        mode: b.mode, studio: b.studio, location_name: b.location_name })),
                    next_class: week.find(c => !c.cancelled) || null,
                    week,
                    attendance: { month: rate(att.filter(r => r.date >= monthStart)), last_90_days: rate(att), recent: att.slice(0, 6) },
                    last_note: note,
                    // Families see a child's birthday on the day itself only.
                    birthday: birthdayWithin(u.dob, today, 1),
                    // Cancelled classes still to be given back (owed, or scheduled with a date).
                    makeups: batches.length ? (await makeupRows('s.batch_id = ANY($1::int[]) AND s.closed_at IS NULL', [batches.map(b => Number(b.id))])) : [],
                });
            }
            const in60 = isoAddDays(today, 60), in30 = isoAddDays(today, 30);
            const exams = await forThisFamily(req, (await pool.query(
                `SELECT id, exam_name, course, to_char(exam_date, 'YYYY-MM-DD') AS exam_date, exam_time, location, recipient_ids
                   FROM grade_exams WHERE exam_date BETWEEN $1 AND $2 ORDER BY exam_date`, [today, in60])).rows, { courseKey: 'course' });
            const events = await forThisFamily(req, (await pool.query(
                `SELECT id, title, to_char(event_date, 'YYYY-MM-DD') AS event_date, event_time, location, image_url, recipient_ids
                   FROM events WHERE is_active = true AND event_date BETWEEN $1 AND $2 ORDER BY event_date`, [today, in30])).rows);
            const notices = (await forThisFamily(req, (await pool.query(
                `SELECT id, title, priority, created_at, recipient_ids FROM notices
                  WHERE is_active = true AND (expiry_date IS NULL OR expiry_date >= $1) ORDER BY created_at DESC LIMIT 20`, [today])).rows)).slice(0, 3);
            const materials = await forThisFamily(req, (await pool.query(
                `SELECT id, recipient_ids, course FROM book_materials WHERE created_at >= NOW() - INTERVAL '30 days'`)).rows, { courseKey: 'course' });
            const strip = (r) => { const { recipient_ids, ...rest } = r; return rest; };
            const holidays = (await pool.query(
                `SELECT to_char(holiday_date, 'YYYY-MM-DD') AS date, name, note FROM holidays
                  WHERE holiday_date BETWEEN $1 AND $2 ORDER BY holiday_date`, [today, in60])).rows;
            res.json({ today, now: time, students, exams: exams.map(strip), events: events.map(strip), notices: notices.map(strip),
                new_materials: materials.length, holidays });
        } catch (error) {
            console.error('Error building home summary:', error);
            res.status(500).json({ message: 'Server error loading your home page.' });
        }
    });

    // Teacher home: today's classes and what to mark, the week ahead, my
    // students, who is missing classes, birthdays, exams and events.
    app.get('/api/teacher/summary', ensureAuthenticated, async (req, res) => {
        try {
            const me = req.session.user;
            const { date: today, time } = istNow();
            const batches = await batchRowsWhere(`b.teacher_id = ANY($1::int[])`, [await teacherIdsFor(req)]);
            const ids = batches.map(b => Number(b.id));
            const studentSet = new Set();
            for (const b of batches) for (const s of (Array.isArray(b.student_ids) ? b.student_ids : [])) studentSet.add(Number(s));
            const studentRows = studentSet.size ? (await pool.query(
                `SELECT id, COALESCE(display_name, name) AS name, user_id, contact_number AS phone, father_name AS parent_name,
                        to_char(dob, 'YYYY-MM-DD') AS dob FROM users
                  WHERE id = ANY($1::int[]) AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')`, [[...studentSet]])).rows : [];
            const byId = new Map(studentRows.map(r => [Number(r.id), r]));
            const person = (sid) => { const r = byId.get(Number(sid)); return r ? { student_id: Number(r.id), name: r.name, user_id: r.user_id, phone: r.phone, parent_name: r.parent_name } : null; };

            // Sessions of my batches in the last 7 days and today.
            const sess = ids.length ? (await pool.query(
                `SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS date, status, marked_at, cancel_reason FROM class_sessions
                  WHERE batch_id = ANY($1::int[]) AND session_date BETWEEN $2 AND $3`, [ids, isoAddDays(today, -7), today])).rows : [];
            const sessOf = (bid, d) => sess.find(r => Number(r.batch_id) === Number(bid) && r.date === d);
            const countIn = (b) => (Array.isArray(b.student_ids) ? b.student_ids : []).filter(x => byId.has(Number(x))).length;

            const todayClasses = [];
            const teacherHolidays = await holidaysIn(isoAddDays(today, -7), today);
            for (const b of (teacherHolidays.has(today) ? [] : batches)) for (const sl of batchSlots(b).filter(x => x.day === isoWeekday(today))) {
                const start = hhmm(sl.start_time), end = hhmm(sl.end_time), sx = sessOf(b.id, today);
                todayClasses.push({ batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name, start_time: start, end_time: end,
                    students: countIn(b), studio: b.studio, location_name: b.location_name, mode: b.mode,
                    cancel_reason: sx && sx.status === 'cancelled' ? (sx.cancel_reason || null) : null,
                    state: sx && sx.status === 'cancelled' ? 'cancelled' : sx && sx.marked_at ? 'marked'
                        : end && end <= time ? 'not_marked' : start && start <= time ? 'running' : 'upcoming' });
            }
            // Make-up classes today (may be on a day the batch does not normally meet).
            if (ids.length) {
                const mk = (await pool.query(`SELECT batch_id, start_time, end_time, marked_at FROM class_sessions
                                               WHERE status = 'makeup' AND batch_id = ANY($1::int[]) AND session_date = $2`, [ids, today])).rows;
                for (const m of mk) {
                    const b = batches.find(x => Number(x.id) === Number(m.batch_id));
                    const start = hhmm(m.start_time), end = hhmm(m.end_time);
                    const row = { batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name, start_time: start, end_time: end,
                        students: countIn(b), studio: b.studio, location_name: b.location_name, mode: b.mode, is_makeup: true,
                        state: m.marked_at ? 'marked' : end && end <= time ? 'not_marked' : start && start <= time ? 'running' : 'upcoming' };
                    const i = todayClasses.findIndex(c => c.batch_id === row.batch_id);
                    if (i >= 0) todayClasses[i] = row; else todayClasses.push(row);
                }
            }
            todayClasses.sort((a, c) => a.start_time.localeCompare(c.start_time));

            const unmarked = [];
            for (let i = 7; i >= 1; i--) {
                const d = isoAddDays(today, -i);
                if (teacherHolidays.has(d)) continue;
                for (const b of batches) {
                    if (!countIn(b)) continue;
                    if (b.created_at && new Date(b.created_at).toISOString().slice(0, 10) > d) continue;
                    for (const sl of batchSlots(b).filter(x => x.day === isoWeekday(d))) {
                        const sx = sessOf(b.id, d);
                        if (sx && (sx.marked_at || sx.status === 'cancelled')) continue;
                        unmarked.push({ batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name, date: d, start_time: hhmm(sl.start_time) });
                    }
                }
            }
            for (const c of todayClasses.filter(c => c.state === 'not_marked')) unmarked.push({ batch_id: c.batch_id, batch_name: c.batch_name, course_name: c.course_name, date: today, start_time: c.start_time });
            unmarked.sort((a, c) => c.date.localeCompare(a.date) || a.start_time.localeCompare(c.start_time));

            const week = (await upcomingClasses(batches, 7)).filter(c => c.date !== today);

            // Attendance in my batches, last 30 days.
            const marks = ids.length ? (await pool.query(
                `SELECT a.student_id, s.batch_id, a.status FROM attendance a JOIN class_sessions s ON s.id = a.session_id
                  WHERE s.batch_id = ANY($1::int[]) AND s.status <> 'cancelled' AND s.session_date >= $2::date - 30
                  ORDER BY s.session_date DESC`, [ids, today])).rows : [];
            const okCount = marks.filter(m => m.status === 'present' || m.status === 'late').length;
            const groups = new Map();
            for (const m of marks) { const k = `${m.student_id}:${m.batch_id}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
            const low = [];
            for (const list of groups.values()) {
                const p = person(list[0].student_id);
                if (!p || list.length < 3) continue;
                const ok = list.filter(m => m.status === 'present' || m.status === 'late').length;
                const pct = Math.round((ok / list.length) * 100);
                let streak = 0; for (const m of list) { if (m.status === 'absent') streak++; else break; }
                if (pct < 75 || streak >= 3) {
                    const b = batches.find(x => Number(x.id) === Number(list[0].batch_id));
                    low.push({ ...p, batch_id: Number(list[0].batch_id), batch_name: b ? b.batch_name : '', classes: list.length, attended: ok, percentage: pct, missed_in_a_row: streak });
                }
            }
            low.sort((a, c) => a.percentage - c.percentage);

            const birthdays = studentRows.map(r => ({ ...person(r.id), ...birthdayWithin(r.dob, today) })).filter(x => x.date)
                .sort((a, c) => a.in_days - c.in_days);
            const myCourses = [...new Set(batches.map(b => String(b.course_name || '').trim().toLowerCase()).filter(Boolean))];
            const exams = (await pool.query(
                `SELECT id, exam_name, course, to_char(exam_date, 'YYYY-MM-DD') AS exam_date, exam_time, location FROM grade_exams
                  WHERE exam_date BETWEEN $1 AND $2 ORDER BY exam_date`, [today, isoAddDays(today, 60)])).rows
                .filter(e => !e.course || myCourses.includes(String(e.course).trim().toLowerCase()));
            const events = (await pool.query(
                `SELECT id, title, to_char(event_date, 'YYYY-MM-DD') AS event_date, event_time, location FROM events
                  WHERE is_active = true AND event_date BETWEEN $1 AND $2 ORDER BY event_date`, [today, isoAddDays(today, 30)])).rows;

            res.json({
                today, now: time,
                counts: { batches: batches.length, students: studentRows.length, classes_this_week: week.length + todayClasses.length },
                today_classes: todayClasses,
                next_class: todayClasses.find(c => c.state === 'upcoming' || c.state === 'running') || week.find(c => !c.cancelled) || null,
                unmarked, week,
                attendance: { classes: marks.length, percentage: marks.length ? Math.round((okCount / marks.length) * 100) : null, low },
                birthdays, exams, events,
                makeups: ids.length ? await makeupRows('s.batch_id = ANY($1::int[]) AND s.closed_at IS NULL', [ids]) : [],
                batches: batches.map(b => ({ id: Number(b.id), name: b.batch_name, course_name: b.course_name, students: countIn(b),
                    slots: batchSlots(b).map(x => ({ day: x.day, start_time: hhmm(x.start_time), end_time: hhmm(x.end_time) })) })),
            });
        } catch (error) {
            console.error('Error building teacher summary:', error);
            res.status(500).json({ message: 'Server error loading your home page.' });
        }
    });

    // Admin dashboard: what needs attention. Low attendance (last N days),
    // fees still to collect this month, and students not placed in a batch
    // for a course they take. Each list is what the dashboard opens on click.
    app.get('/api/admin/insights', ensureAdmin, async (req, res) => {
        try {
            const days = Math.min(180, Math.max(7, parseInt(req.query.days, 10) || 30));
            const threshold = Math.min(100, Math.max(1, parseInt(req.query.threshold, 10) || 75));
            const today = todayIso();
            const now = new Date();
            const period = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;

            const students = (await pool.query(
                `SELECT u.id, COALESCE(u.display_name, u.name) AS name, u.user_id, u.contact_number AS phone,
                        u.father_name AS parent_name, u.courses
                   FROM users u
                  WHERE LOWER(TRIM(u.role)) = 'student' AND u.is_deleted = false
                    AND (u.status IS NULL OR LOWER(u.status) = 'active')`)).rows;
            const byId = new Map(students.map(st => [Number(st.id), st]));
            const who = (sid) => {
                const st = byId.get(Number(sid));
                return st ? { student_id: Number(st.id), name: st.name, user_id: st.user_id, phone: st.phone, parent_name: st.parent_name } : null;
            };
            const batches = (await pool.query(
                `SELECT b.id, b.batch_name, b.course_id, b.student_ids, c.name AS course_name, t.name AS teacher_name
                   FROM batches b LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users t ON t.id = b.teacher_id`)).rows;
            const batchById = new Map(batches.map(b => [Number(b.id), b]));

            // --- Low attendance -------------------------------------------------
            const marks = (await pool.query(
                `SELECT a.student_id, s.batch_id, a.status, to_char(s.session_date, 'YYYY-MM-DD') AS date
                   FROM attendance a JOIN class_sessions s ON s.id = a.session_id
                  WHERE s.status <> 'cancelled'
                    AND s.session_date >= ($1::date - ($2 || ' days')::interval) AND s.session_date <= $1::date
                  ORDER BY s.session_date DESC`, [today, String(days)])).rows;
            const groups = new Map();
            for (const m of marks) {
                const key = `${m.student_id}:${m.batch_id}`;
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(m);
            }
            const lowAttendance = [];
            for (const list of groups.values()) {
                const person = who(list[0].student_id);
                if (!person) continue;
                const attended = list.filter(m => m.status === 'present' || m.status === 'late').length;
                const pct = Math.round((attended / list.length) * 100);
                let streak = 0; // most recent classes missed in a row
                for (const m of list) { if (m.status === 'absent') streak++; else break; }
                if (list.length >= 3 && (pct < threshold || streak >= 3)) {
                    const b = batchById.get(Number(list[0].batch_id));
                    lowAttendance.push({
                        ...person, batch_id: Number(list[0].batch_id), batch_name: b ? b.batch_name : '',
                        course_name: b ? b.course_name : '', teacher_name: b ? b.teacher_name : '',
                        classes: list.length, attended, absent: list.filter(m => m.status === 'absent').length,
                        percentage: pct, missed_in_a_row: streak,
                        last_attended: (list.find(m => m.status === 'present' || m.status === 'late') || {}).date || null,
                    });
                }
            }
            lowAttendance.sort((a, b) => a.percentage - b.percentage || b.missed_in_a_row - a.missed_in_a_row);

            // --- Fees to collect ------------------------------------------------
            const inv = (await pool.query(
                `SELECT i.id, i.student_id, i.amount, LOWER(COALESCE(i.status, '')) AS status, i.billing_period,
                        to_char(i.due_date, 'YYYY-MM-DD') AS due_date,
                        EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status = 'submitted') AS verifying
                   FROM invoices i`)).rows;
            // Every bill counts, also of a student who has since left: the same
            // bills Fee Management adds up, so the two screens show one figure.
            // "due" and "overdue" are this month's; earlier months are "older_due".
            const fees = { period, billed: 0, collected: 0, due: 0, due_students: 0, overdue: 0, overdue_students: 0,
                verifying: 0, verifying_bills: 0, older_due: 0, older_bills: 0, older_students: 0,
                total_due: 0, owing_students: 0 };
            const owing = new Map();
            const dueNow = new Set(), overdueNow = new Set(), olderOwing = new Set();
            for (const i of inv) {
                const amt = Number(i.amount || 0);
                const paid = i.status === 'paid';
                const thisMonth = i.billing_period === period;
                if (thisMonth) { fees.billed += amt; if (paid) fees.collected += amt; }
                // Paid, or waived (on leave: nothing to collect).
                if (paid || i.status === 'waived') continue;
                if (i.verifying) { fees.verifying += amt; fees.verifying_bills++; }
                const overdue = !!(i.due_date && i.due_date < today);
                if (thisMonth) {
                    fees.due += amt; dueNow.add(i.student_id);
                    if (overdue) { fees.overdue += amt; overdueNow.add(i.student_id); }
                } else { fees.older_due += amt; fees.older_bills++; olderOwing.add(i.student_id); }
                const o = owing.get(i.student_id) || { amount: 0, overdue_amount: 0, bills: 0, verifying: 0 };
                o.amount += amt; o.bills++; if (overdue) o.overdue_amount += amt; if (i.verifying) o.verifying += amt;
                owing.set(i.student_id, o);
            }
            // Names of students who owe but are no longer active.
            const gone = [...owing.keys()].filter(sid => !byId.has(Number(sid)));
            const goneById = new Map(!gone.length ? [] : (await pool.query(
                `SELECT u.id, COALESCE(u.display_name, u.name) AS name, u.user_id, u.contact_number AS phone, u.father_name AS parent_name
                   FROM users u WHERE u.id = ANY($1::int[])`, [gone])).rows.map(u => [Number(u.id), u]));
            const pendingFees = [...owing.entries()].map(([sid, o]) => {
                const g = goneById.get(Number(sid));
                const person = who(sid) || (g ? { student_id: Number(g.id), name: g.name, user_id: g.user_id, phone: g.phone, parent_name: g.parent_name, inactive: true } : null);
                return { ...person, ...o };
            }).filter(x => x.student_id)
                .sort((a, b) => b.overdue_amount - a.overdue_amount || b.amount - a.amount);
            fees.due_students = dueNow.size;
            fees.overdue_students = overdueNow.size;
            fees.older_students = olderOwing.size;
            fees.total_due = fees.due + fees.older_due;
            fees.owing_students = pendingFees.length;

            // --- Not in a batch -------------------------------------------------
            const courses = (await pool.query('SELECT id, name FROM courses')).rows;
            const courseByName = new Map(courses.map(c => [String(c.name).trim().toLowerCase(), c]));
            const courseById = new Map(courses.map(c => [Number(c.id), c]));
            const grades = (await pool.query(
                `SELECT scg.student_id, scg.course_id, g.name AS grade_name FROM student_course_grades scg
                   LEFT JOIN grades g ON g.id = scg.grade_id`)).rows;
            const gradeOf = new Map(grades.map(g => [`${g.student_id}:${g.course_id}`, g.grade_name]));
            const inBatch = new Set();
            const anyBatch = new Set();
            for (const b of batches) for (const sid of (Array.isArray(b.student_ids) ? b.student_ids : [])) {
                inBatch.add(`${Number(sid)}:${Number(b.course_id)}`); anyBatch.add(Number(sid));
            }
            const notInBatch = [];
            for (const st of students) {
                const sid = Number(st.id);
                const ids = new Set(grades.filter(g => Number(g.student_id) === sid).map(g => Number(g.course_id)));
                for (const n of safeJsonArray(st.courses)) {
                    const c = courseByName.get(String(n).trim().toLowerCase());
                    if (c) ids.add(Number(c.id));
                }
                if (ids.size === 0) {
                    if (!anyBatch.has(sid)) notInBatch.push({ ...who(sid), course_id: null, course_name: null, grade_name: null });
                    continue;
                }
                for (const cid of ids) {
                    if (inBatch.has(`${sid}:${cid}`)) continue;
                    notInBatch.push({ ...who(sid), course_id: cid, course_name: (courseById.get(cid) || {}).name || null,
                        grade_name: gradeOf.get(`${sid}:${cid}`) || null,
                        batches: batches.filter(b => Number(b.course_id) === cid).map(b => ({ id: Number(b.id), name: b.batch_name })) });
                }
            }
            notInBatch.sort((a, b) => String(a.course_name || '~').localeCompare(String(b.course_name || '~')) || String(a.name).localeCompare(String(b.name)));

            // --- India "now": date, time, weekday ------------------------------
            const istParts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
                hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'long' }).formatToParts(new Date()).map(p => [p.type, p.value]));
            const nowTime = `${istParts.hour === '24' ? '00' : istParts.hour}:${istParts.minute}`;
            const dayName = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
            const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
            const slotsOf = (b) => {
                let t = b.time_slots;
                if (typeof t === 'string') { try { t = JSON.parse(t); } catch { t = []; } }
                return Array.isArray(t) ? t.filter(x => x && x.day) : [];
            };
            const fullBatches = (await pool.query(
                `SELECT b.id, b.batch_name, b.course_id, b.student_ids, b.time_slots, b.max_students, b.created_at,
                        c.name AS course_name, t.name AS teacher_name
                   FROM batches b LEFT JOIN courses c ON c.id = b.course_id LEFT JOIN users t ON t.id = b.teacher_id`)).rows;
            const activeIds = new Set(students.map(st => Number(st.id)));
            const countIn = (b) => (Array.isArray(b.student_ids) ? b.student_ids : []).filter(x => activeIds.has(Number(x))).length;

            // Course places ("head count across courses"): a student counts once
            // per course they have a grade in OR a batch of. 338 students can be
            // 383 places when some take two courses.
            const placeMap = new Map();   // course_id -> { students:Set, graded:Set, batched:Set }
            const slot = (cid) => { if (!placeMap.has(cid)) placeMap.set(cid, { all: new Set(), graded: new Set(), batched: new Set() }); return placeMap.get(cid); };
            for (const g of grades) if (activeIds.has(Number(g.student_id))) { const p = slot(Number(g.course_id)); p.all.add(Number(g.student_id)); p.graded.add(Number(g.student_id)); }
            for (const b of fullBatches) for (const sid of (Array.isArray(b.student_ids) ? b.student_ids : [])) {
                if (!activeIds.has(Number(sid))) continue;
                const p = slot(Number(b.course_id)); p.all.add(Number(sid)); p.batched.add(Number(sid));
            }
            const enrolments = {
                total: [...placeMap.values()].reduce((t, p) => t + p.all.size, 0),
                by_course: [...placeMap.entries()].map(([cid, p]) => ({
                    course_id: cid, course: (courseById.get(cid) || {}).name || 'Other', count: p.all.size,
                    in_batch: p.batched.size, graded: p.graded.size,
                    batches: fullBatches.filter(b => Number(b.course_id) === cid && countIn(b) > 0).length,
                })).sort((a, b) => b.count - a.count),
            };

            // 1. Classes held in the last 7 days with no attendance marked.
            const since = addDays(today, -7);
            const sessRows = (await pool.query(
                `SELECT batch_id, to_char(session_date, 'YYYY-MM-DD') AS date, status, marked_at
                   FROM class_sessions WHERE session_date BETWEEN $1 AND $2`, [since, today])).rows;
            const handled = new Set(sessRows.filter(r => r.marked_at || r.status === 'cancelled').map(r => `${r.batch_id}:${r.date}`));
            const insightHolidays = await holidaysIn(since, today);
            const unmarked = [];
            for (let i = 7; i >= 0; i--) {
                const date = addDays(today, -i);
                if (insightHolidays.has(date)) continue;
                const wd = dayName(date);
                for (const b of fullBatches) {
                    if (!countIn(b)) continue;
                    if (b.created_at && new Date(b.created_at).toISOString().slice(0, 10) > date) continue;
                    for (const sl of slotsOf(b).filter(x => x.day === wd)) {
                        const end = String(sl.end_time || sl.start_time || '23:59').slice(0, 5);
                        if (date === today && end > nowTime) continue; // not over yet
                        if (handled.has(`${b.id}:${date}`)) continue;
                        unmarked.push({ batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name,
                            teacher_name: b.teacher_name, date, start_time: String(sl.start_time || '').slice(0, 5),
                            end_time: String(sl.end_time || '').slice(0, 5), students: countIn(b) });
                    }
                }
            }
            unmarked.sort((x, y) => y.date.localeCompare(x.date) || x.start_time.localeCompare(y.start_time));

            // 2. Today's classes.
            const todayName = dayName(today);
            const todayClasses = [];
            for (const b of fullBatches) {
                if (!countIn(b)) continue;
                for (const sl of slotsOf(b).filter(x => x.day === todayName)) {
                    const start = String(sl.start_time || '').slice(0, 5), end = String(sl.end_time || '').slice(0, 5);
                    const sess = sessRows.find(r => Number(r.batch_id) === Number(b.id) && r.date === today);
                    todayClasses.push({ batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name,
                        teacher_name: b.teacher_name, start_time: start, end_time: end, students: countIn(b),
                        state: sess && sess.status === 'cancelled' ? 'cancelled' : sess && sess.marked_at ? 'marked'
                            : end && end <= nowTime ? 'not_marked' : start && start <= nowTime ? 'running' : 'upcoming' });
                }
            }
            todayClasses.sort((x, y) => x.start_time.localeCompare(y.start_time));

            // 3. Joiners and leavers this month.
            const monthStart = `${today.slice(0, 7)}-01`;
            const gradedIds = new Set(grades.map(g => Number(g.student_id)));
            const joinerRows = (await pool.query(
                `SELECT id, to_char(date_of_joining, 'YYYY-MM-DD') AS joined FROM users
                  WHERE LOWER(TRIM(role)) = 'student' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')
                    AND date_of_joining >= $1 ORDER BY date_of_joining DESC`, [monthStart])).rows;
            const joiners = joinerRows.map(r => ({ ...who(r.id), joined: r.joined, fee_set: gradedIds.has(Number(r.id)),
                in_batch: anyBatch.has(Number(r.id)) })).filter(x => x.student_id);
            const leavers = (await pool.query(
                `SELECT id, COALESCE(display_name, name) AS name, user_id, contact_number AS phone, father_name AS parent_name,
                        CASE WHEN is_deleted THEN 'deleted' ELSE LOWER(status) END AS state, to_char(updated_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS changed
                   FROM users WHERE LOWER(TRIM(role)) = 'student' AND (is_deleted = true OR LOWER(COALESCE(status, 'active')) <> 'active')
                    AND updated_at >= $1 ORDER BY updated_at DESC`, [monthStart])).rows
                .map(r => ({ student_id: Number(r.id), name: r.name, user_id: r.user_id, phone: r.phone, parent_name: r.parent_name, state: r.state, changed: r.changed }));

            // 4. Birthdays in the next 7 days.
            const dobRows = (await pool.query(
                `SELECT id, to_char(dob, 'YYYY-MM-DD') AS dob FROM users
                  WHERE LOWER(TRIM(role)) = 'student' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active') AND dob IS NOT NULL`)).rows;
            const birthdays = [];
            for (let i = 0; i < 7; i++) {
                const d = addDays(today, i);
                for (const r of dobRows) {
                    if (!r.dob || r.dob.slice(5) !== d.slice(5)) continue;
                    const person = who(r.id);
                    if (person) birthdays.push({ ...person, date: d, turns: Number(d.slice(0, 4)) - Number(r.dob.slice(0, 4)), in_days: i });
                }
            }

            // 5. Demo enquiries still pending after 2 days.
            const demos = (await pool.query(
                `SELECT id, student_name, parent_name, phone, course, to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS asked,
                        to_char(preferred_date, 'YYYY-MM-DD') AS preferred_date,
                        (NOW() - created_at > INTERVAL '2 days') AS stale
                   FROM demo_bookings WHERE LOWER(COALESCE(status, 'pending')) = 'pending' ORDER BY created_at`)).rows;

            // 6. Batches full, over the limit, or nearly empty.
            const capacity = fullBatches.map(b => ({ batch_id: Number(b.id), batch_name: b.batch_name, course_name: b.course_name,
                teacher_name: b.teacher_name, students: countIn(b), max_students: b.max_students ? Number(b.max_students) : null }))
                .map(b => ({ ...b, state: b.max_students && b.students > b.max_students ? 'over' : b.max_students && b.students >= b.max_students ? 'full'
                    : b.students <= 2 ? (b.students === 0 ? 'empty' : 'small') : null }))
                .filter(b => b.state)
                .sort((x, y) => ['over', 'full', 'empty', 'small'].indexOf(x.state) - ['over', 'full', 'empty', 'small'].indexOf(y.state));

            // 7. Monthly fees: billed vs collected, last 6 months.
            const months = [];
            for (let i = 5; i >= 0; i--) {
                const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
                months.push(`${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`);
            }
            const trendRows = (await pool.query(
                `SELECT billing_period, SUM(amount)::float AS billed,
                        SUM(amount) FILTER (WHERE LOWER(status) = 'paid')::float AS collected
                   FROM invoices WHERE billing_period = ANY($1) GROUP BY billing_period`, [months])).rows;
            const trend = months.map(m => {
                const r = trendRows.find(x => x.billing_period === m) || {};
                return { period: m, billed: Number(r.billed || 0), collected: Number(r.collected || 0) };
            });

            // 8. Extra bills still open: how many have paid.
            const extra = (await pool.query(
                `SELECT c.id, c.title, c.category, c.mode, to_char(c.due_date, 'YYYY-MM-DD') AS due_date,
                        COUNT(i.id)::int AS bills, COUNT(i.id) FILTER (WHERE LOWER(i.status) = 'paid')::int AS paid,
                        COALESCE(SUM(i.amount) FILTER (WHERE LOWER(i.status) = 'paid'), 0)::float AS paid_amount,
                        COALESCE(SUM(i.amount) FILTER (WHERE LOWER(i.status) <> 'paid'), 0)::float AS due_amount
                   FROM fee_charges c LEFT JOIN invoices i ON i.charge_id = c.id
                  WHERE c.status = 'open' GROUP BY c.id ORDER BY c.created_at DESC`)).rows;

            res.json({
                generated_at: new Date().toISOString(),
                attendance: { days, threshold, count: lowAttendance.length, students: lowAttendance },
                counts: { students: students.length, batches: fullBatches.length, batches_with_students: fullBatches.filter(b => countIn(b) > 0).length,
                    course_places: enrolments.total },
                enrolments,
                unmarked: { count: unmarked.length, classes: unmarked },
                signups_pending: (await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE is_deleted = false AND LOWER(COALESCE(status, '')) = 'pending' AND LOWER(role) = 'student'`)).rows[0].n,
                app_usage: await (async () => {
                    // A student "uses the app" when the family's login (the parent's
                    // row for a child, else their own) has signed in at least once.
                    // Family-wide: the latest use by any login on the same phone.
                    const r = (await pool.query(`
                        SELECT COUNT(*)::int AS students,
                               COUNT(*) FILTER (WHERE l.last_login_at IS NOT NULL)::int AS signed_in,
                               COUNT(*) FILTER (WHERE l.last_login_at >= NOW() - INTERVAL '30 days')::int AS active_30d,
                               COUNT(*) FILTER (WHERE l.last_login_client = 'android')::int AS android,
                               COUNT(*) FILTER (WHERE l.last_login_client = 'iphone')::int AS iphone,
                               COUNT(*) FILTER (WHERE s.registered_via IN ('app', 'website'))::int AS self_registered
                          FROM users s LEFT JOIN users p ON p.id = s.parent_id
                          LEFT JOIN LATERAL (
                              SELECT x.last_login_at, x.last_login_client FROM users x
                               WHERE x.is_deleted = false AND x.last_login_at IS NOT NULL
                                 AND (x.id = s.id OR x.id = s.parent_id
                                      OR (LENGTH(REGEXP_REPLACE(COALESCE(s.contact_number, p.contact_number, ''), '\\D', '', 'g')) >= 7
                                          AND RIGHT(REGEXP_REPLACE(COALESCE(x.contact_number, ''), '\\D', '', 'g'), 10)
                                            = RIGHT(REGEXP_REPLACE(COALESCE(s.contact_number, p.contact_number, ''), '\\D', '', 'g'), 10)))
                               ORDER BY x.last_login_at DESC LIMIT 1) l ON true
                         WHERE LOWER(s.role) = 'student' AND s.is_deleted = false AND (s.status IS NULL OR LOWER(s.status) = 'active')`)).rows[0];
                    const t = (await pool.query(`
                        SELECT COUNT(*)::int AS teachers,
                               COUNT(*) FILTER (WHERE last_login_at IS NOT NULL)::int AS teachers_signed_in
                          FROM users WHERE LOWER(role) = 'teacher' AND is_deleted = false AND (status IS NULL OR LOWER(status) = 'active')`)).rows[0];
                    return { ...r, ...t };
                })(),
                leave_requests: await (async () => {
                    const rows = (await pool.query(`${LEAVE_SELECT} WHERE l.status = 'pending' ORDER BY l.from_date, l.id LIMIT 20`)).rows;
                    return { pending: rows.length, list: rows.map(r => ({ id: r.id, kind: r.kind, person_name: r.person_name, from_date: r.from_date, to_date: r.to_date, reason: r.reason })) };
                })(),
                makeups: await (async () => {
                    const list = await makeupRows('s.closed_at IS NULL', []);
                    return { owed: list.filter(m => m.state === 'owed').length, scheduled: list.filter(m => m.state === 'scheduled').length, list };
                })(),
                today: { date: today, weekday: todayName, now: nowTime, classes: todayClasses },
                joiners: { month: period, count: joiners.length, fee_not_set: joiners.filter(j => !j.fee_set).length, students: joiners, leavers },
                birthdays: { count: birthdays.length, students: birthdays },
                demos: { pending: demos.length, stale: demos.filter(d => d.stale).length, bookings: demos },
                capacity: { count: capacity.length, batches: capacity },
                trend,
                extra_bills: extra,
                fees: { ...fees, students: pendingFees },
                not_in_batch: { count: notInBatch.length, students_count: new Set(notInBatch.map(x => x.student_id)).size, students: notInBatch },
            });
        } catch (error) {
            console.error('Error building admin insights:', error);
            res.status(500).json({ message: 'Server error building the dashboard.' });
        }
    });

    // --- Demo Booking API Endpoints ---
    // Admin only: these rows hold enquirers' names, phones and emails.
    app.get('/api/demo-bookings', ensureAdmin, async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM demo_bookings ORDER BY created_at DESC');
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching demo bookings:', error);
            res.status(500).json({ message: 'Server error fetching demo bookings.' });
        }
    });

    app.get('/api/demo-bookings/stats', ensureAdmin, async (req, res) => {
        try {
            const result = await pool.query(`
                SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
                       COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
                       COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
                       COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
                       COUNT(*) FILTER (WHERE created_at >= date_trunc('month', NOW()))::int AS "thisMonth"
                FROM demo_bookings`);
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error fetching demo booking stats:', error);
            res.status(500).json({ message: 'Server error fetching stats.' });
        }
    });

    app.post('/api/demo-bookings', async (req, res) => {
        try {
            const { student_name, parent_name, email, phone, course, preferred_date, preferred_time, location, notes, country } = req.body;
            if (!isAdminUser(req) && isBotSubmission(req, { name: student_name || parent_name, email, phone, country, kind: 'demo booking' })) {
                return res.status(201).json({ id: 0, student_name, course, status: 'pending' });
            }
            const leadSource = String(req.body.lead_source || '').slice(0, 60) || null;
            const leadDetail = String(req.body.lead_detail || '').slice(0, 200) || null;
            const landingPage = String(req.body.landing_page || '').slice(0, 120) || null;
            const result = await pool.query(
                `INSERT INTO demo_bookings (student_name, parent_name, email, phone, course, preferred_date, preferred_time, location, notes, country, status, lead_source, lead_detail, landing_page)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11, $12, $13) RETURNING *`,
                [student_name, parent_name, email, phone, course, preferred_date, preferred_time, location, notes, country || null, leadSource, leadDetail, landingPage]
            );
            res.status(201).json(result.rows[0]);

            // Notify admins about new demo booking (fire-and-forget)
            (async () => {
                try {
                    const admins = await getActiveAdmins();
                    const name = student_name || parent_name || 'New student';
                    for (const admin of admins) {
                        createNotificationForUser(
                            admin.id,
                            'New Demo Booking',
                            `New demo booking from "${name}"${course ? ` for ${course}` : ''}${country ? ` (${country})` : ''}${leadSource ? ` · via ${leadSource}` : ''}.`,
                            'Info'
                        );
                    }
                    console.log(`[DemoBooking] Notified ${admins.length} admins for new booking "${name}"`);
                } catch (e) {
                    console.error('[DemoBooking] Error sending admin notifications:', e.message);
                }
            })();

            // Email the parent (confirmation) + admin (notification).
            try {
                const who = student_name || parent_name || 'Student';
                const when = [preferred_date, preferred_time].filter(Boolean).join(' ');
                if (email) {
                    const confMsg = `Thank you for booking a demo class with Nadanaloga Academy!\n\n` +
                        `Student: ${who}\nCourse: ${course || 'Not specified'}\n` +
                        `Preferred: ${when || 'To be confirmed'}\n${location ? `Location: ${location}\n` : ''}` +
                        `\nOur team will contact you shortly to confirm the schedule. See you soon!`;
                    sendEmailBackground(email, parent_name || who, 'Demo Class Booking Received - Nadanaloga', confMsg, 'essential');
                }
                const adminMsg = `A new demo class booking was received:\n\n` +
                    `Student: ${student_name || 'N/A'}\nParent: ${parent_name || 'N/A'}\n` +
                    `Email: ${email || 'N/A'}\nPhone: ${phone || 'N/A'}\nCourse: ${course || 'N/A'}\n` +
                    `Preferred: ${when || 'N/A'}\n${location ? `Location: ${location}\n` : ''}${notes ? `Notes: ${notes}\n` : ''}` +
                    `\nReview it in the admin panel (Demo Bookings).`;
                sendEmailBackground(ADMIN_NOTIFY_EMAIL, 'Admin', 'New Demo Booking - Nadanaloga Academy', adminMsg);
            } catch (mailErr) {
                console.error('[DemoBooking] email error:', mailErr.message);
            }
        } catch (error) {
            console.error('Error creating demo booking:', error);
            res.status(500).json({ message: 'Server error creating demo booking.' });
        }
    });

    app.put('/api/demo-bookings/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { status, scheduled_date, scheduled_time, assigned_teacher, notes } = req.body;
            // Partial update: a field left out of the body keeps its value. Before,
            // a status-only update (e.g. "Confirm") nulled the enquirer's notes.
            const result = await pool.query(
                `UPDATE demo_bookings SET
                    status = COALESCE($1, status),
                    scheduled_date = COALESCE($2, scheduled_date),
                    scheduled_time = COALESCE($3, scheduled_time),
                    assigned_teacher = COALESCE($4, assigned_teacher),
                    notes = COALESCE($5, notes),
                    updated_at = NOW()
                 WHERE id = $6 RETURNING *`,
                [status ?? null, scheduled_date ?? null, scheduled_time ?? null, assigned_teacher ?? null, notes ?? null, id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Demo booking not found' });
            }
            res.json(result.rows[0]);

            // Send demo booking status email (fire-and-forget)
            const booking = result.rows[0];
            if (booking.email && status) {
                (async () => {
                    try {
                        const statusMessages = {
                            confirmed: `Your demo class has been confirmed!\n\n📅 Date: ${scheduled_date || booking.preferred_date || 'TBA'}\n🕐 Time: ${scheduled_time || booking.preferred_time || 'TBA'}\n👨‍🏫 Teacher: ${assigned_teacher || 'To be assigned'}\n📚 Course: ${booking.course || 'Not specified'}\n\nWe look forward to seeing you!`,
                            cancelled: `We regret to inform you that your demo class booking has been cancelled.\n\n📚 Course: ${booking.course || 'Not specified'}\n\n${notes ? `📝 Note: ${notes}` : ''}\n\nPlease contact us if you'd like to reschedule.`,
                            completed: `Thank you for attending the demo class!\n\n📚 Course: ${booking.course || 'Not specified'}\n\nWe hope you enjoyed the experience. Contact us to enroll!`,
                        };
                        const msg = statusMessages[status] || `Your demo booking status has been updated to: ${status}.`;
                        const name = booking.student_name || booking.parent_name || 'Student';
                        sendEmailBackground(booking.email, name, `Demo Class - ${status.charAt(0).toUpperCase() + status.slice(1)}`, msg + '\n\nBest regards,\nNadanaloga Academy Team', 'essential');
                    } catch (e) {
                        console.error('[DemoBooking] Error sending email:', e.message);
                    }
                })();
            }

            // Notify admins about demo booking update (fire-and-forget)
            (async () => {
                try {
                    const admins = await getActiveAdmins();
                    const name = booking.student_name || booking.parent_name || 'Student';
                    for (const admin of admins) {
                        createNotificationForUser(
                            admin.id,
                            'Demo Booking Updated',
                            `Demo booking for "${name}" updated to ${status || 'updated'}.`,
                            'Info'
                        );
                    }
                    console.log(`[DemoBooking] Notified ${admins.length} admins for booking update "${name}"`);
                } catch (e) {
                    console.error('[DemoBooking] Error sending admin update notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error updating demo booking:', error);
            res.status(500).json({ message: 'Server error updating demo booking.' });
        }
    });

    // Records that an admin opened the prepared WhatsApp message for this booking
    // (the app opens wa.me on the admin's device; the server never sends it).
    app.post('/api/demo-bookings/:id/whatsapp-sent', ensureAdmin, async (req, res) => {
        const column = req.body?.kind === 'confirm' ? 'confirm_whatsapp_at' : 'ack_whatsapp_at';
        try {
            const result = await pool.query(
                `UPDATE demo_bookings SET ${column} = NOW() WHERE id = $1 RETURNING *`,
                [req.params.id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Demo booking not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error recording WhatsApp send:', error);
            res.status(500).json({ message: 'Server error recording WhatsApp send.' });
        }
    });

    // Demo bookings -> Delete selected (super admin).
    app.post('/api/demo-bookings/delete-selected', ensureSuperAdmin, async (req, res) => {
        try {
            const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
            if (!ids.length) return res.status(400).json({ message: 'Select at least one booking.' });
            const r = await pool.query('DELETE FROM demo_bookings WHERE id = ANY($1::int[]) RETURNING id', [ids]);
            console.log(`[Demo] delete selected by ${req.session.user.id}: ${r.rowCount} bookings`);
            res.json({ deleted: r.rowCount });
        } catch (error) {
            console.error('Error deleting selected demo bookings:', error);
            res.status(500).json({ message: 'Server error deleting demo bookings.' });
        }
    });

    // Demo bookings -> Delete all (super admin).
    app.delete('/api/demo-bookings', ensureSuperAdmin, async (req, res) => {
        try {
            const r = await pool.query('DELETE FROM demo_bookings RETURNING id');
            console.log(`[Demo] delete all by ${req.session.user.id}: ${r.rowCount} bookings`);
            res.json({ deleted: r.rowCount });
        } catch (error) {
            console.error('Error deleting all demo bookings:', error);
            res.status(500).json({ message: 'Server error deleting demo bookings.' });
        }
    });

    app.delete('/api/demo-bookings/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM demo_bookings WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Demo booking not found' });
            }
            res.json({ message: 'Demo booking deleted successfully' });
        } catch (error) {
            console.error('Error deleting demo booking:', error);
            res.status(500).json({ message: 'Server error deleting demo booking.' });
        }
    });

    // --- Event API Endpoints ---
    // Which events, notices, exams and materials a signed-in family sees.
    // A post is for them when it names no one (everyone), or names one of the
    // household's profiles. Exams and materials tied to a course go to families
    // with a student in that course. Admins, teachers and signed-out visitors
    // (the public website) get the list unchanged.
    async function forThisFamily(req, rows, { courseKey = null } = {}) {
        const me = req.session && req.session.user;
        const role = String(me && me.role || '').toLowerCase();
        if (!me || role === 'admin' || role === 'teacher' || me.is_super_admin) return rows;
        const { profiles, memberIds } = await householdFor(req);
        const ids = new Set([Number(me.id), ...memberIds.map(Number)]);
        const norm = (v) => String(v || '').trim().toLowerCase();
        const courses = new Set();
        for (const p of profiles) for (const c of (p.courses || [])) courses.add(norm(c));
        return rows.filter(r => {
            const rec = Array.isArray(r.recipient_ids) ? r.recipient_ids.map(Number) : [];
            if (rec.length) return rec.some(i => ids.has(i));
            if (courseKey && norm(r[courseKey])) return courses.has(norm(r[courseKey]));
            return true;
        });
    }

    // --- Pictures for notices and events ------------------------------------
    // The admin picks a picture in the notice or event form; it is uploaded
    // here first and the form then saves the returned address as image_url.
    const PICTURES_DIR = path.join(UPLOADS_DIR, 'pictures');
    if (!fs.existsSync(PICTURES_DIR)) fs.mkdirSync(PICTURES_DIR, { recursive: true });
    const uploadPicture = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, PICTURES_DIR),
            filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname).toLowerCase()}`),
        }),
        // Photos only: an SVG can carry script, and a phone cannot show one in a notification.
        fileFilter: (req, file, cb) => (['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(file.originalname).toLowerCase())
            ? cb(null, true) : cb(new Error('The picture must be a PNG, JPG or WebP file.'), false)),
        limits: { fileSize: 3 * 1024 * 1024 },
    });
    pool.query('ALTER TABLE notices ADD COLUMN IF NOT EXISTS image_url TEXT')
        .catch(e => console.error('[Pictures] could not add notices.image_url:', e.message));
    // Full address of an uploaded picture, for a push notification.
    const pictureLink = (url) => {
        const u = String(url || '').trim();
        if (!u) return null;
        if (/^https?:\/\//i.test(u)) return u;
        return u.startsWith('/uploads/') ? `${String(process.env.PUBLIC_SITE_URL || 'https://nadanaloga.com').replace(/\/+$/, '')}${u}` : null;
    };
    app.post('/api/admin/pictures', ensureAdmin, (req, res) => uploadPicture.single('image')(req, res, (err) => {
        if (err) return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'The picture is larger than 3 MB. Please use a smaller one.' : err.message });
        if (!req.file) return res.status(400).json({ message: 'Please choose a picture.' });
        res.status(201).json({ url: `/uploads/pictures/${req.file.filename}` });
    }));

    app.get('/api/events', async (req, res) => {
        try {
            const { isPublic } = req.query;
            let query = 'SELECT * FROM events WHERE is_active = true';
            // Signed-out visitors (the public website) only ever see public
            // events; private and family-targeted ones need a login.
            const signedIn = !!(req.session && req.session.user);
            if (isPublic === 'true' || req.query.public === 'true' || !signedIn) {
                query += ' AND is_public = true';
            }
            query += ' ORDER BY event_date DESC';
            const result = await pool.query(query);
            res.json(await forThisFamily(req, result.rows));
        } catch (error) {
            console.error('Error fetching events:', error);
            res.status(500).json({ message: 'Server error fetching events.' });
        }
    });

    app.post('/api/events', ensureAdmin, async (req, res) => {
        try {
            const { title, description, event_date, event_time, location, is_public, recipient_ids, image_url, is_active } = req.body;
            const result = await pool.query(
                `INSERT INTO events (title, description, event_date, event_time, location, is_public, recipient_ids, image_url, is_active)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
                [title, description, event_date, event_time, location, is_public || false, recipient_ids || [], image_url, is_active !== false]
            );
            res.status(201).json(result.rows[0]);

            // Send event emails (fire-and-forget)
            (async () => {
                try {
                    const users = (recipient_ids && recipient_ids.length > 0)
                        ? await getUsersByIds(recipient_ids)
                        : await getActiveUsers();
                    const msg = `You're invited to an upcoming event!\n\n🎉 Event: ${title}\n📅 Date: ${event_date || 'To be announced'}\n🕐 Time: ${event_time || 'To be announced'}\n📍 Location: ${location || 'To be announced'}\n\n${description ? `📝 Description:\n${description}` : ''}\n\nWe look forward to seeing you there!\n\nBest regards,\nNadanaloga Academy Team`;
                    for (const user of users) {
                        sendEmailBackground(user.email, user.name, `Event Invitation - ${title}`, msg);
                        createNotificationForUser(user.id, 'New Event', `New event: "${title}" on ${event_date || 'TBA'}.`, 'Info', null, pictureLink(image_url));
                    }
                    console.log(`[Event] Sent event emails to ${users.length} users for "${title}"`);
                } catch (e) {
                    console.error('[Event] Error sending event emails:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating event:', error);
            res.status(500).json({ message: 'Server error creating event.' });
        }
    });

    // UPDATE only the columns the client actually sent. The edit forms send a
    // subset of fields, and a full "SET every column" turned the rest to NULL
    // (a notice's recipients, an event's image, a material's file link, a
    // location's is_active...). Returns the updated row, or null if not found.
    const updateSentColumns = async (table, id, body, columns) => {
        const sets = [];
        const vals = [];
        for (const col of columns) {
            if (body[col] !== undefined) { vals.push(body[col]); sets.push(`${col} = $${vals.length}`); }
        }
        vals.push(id);
        const sql = sets.length
            ? `UPDATE ${table} SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *`
            : `SELECT * FROM ${table} WHERE id = $1`;
        const r = await pool.query(sql, sets.length ? vals : [id]);
        return r.rows[0] || null;
    };

    app.put('/api/events/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const row = await updateSentColumns('events', id, req.body || {}, ['title', 'description', 'event_date', 'event_time', 'location', 'is_public', 'recipient_ids', 'image_url', 'is_active']);
            const result = { rows: row ? [row] : [] };
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Event not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating event:', error);
            res.status(500).json({ message: 'Server error updating event.' });
        }
    });

    app.delete('/api/events/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM events WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Event not found' });
            }
            res.json({ message: 'Event deleted successfully' });
        } catch (error) {
            console.error('Error deleting event:', error);
            res.status(500).json({ message: 'Server error deleting event.' });
        }
    });

    // --- Grade Exam API Endpoints ---
    app.get('/api/grade-exams', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM grade_exams ORDER BY exam_date DESC');
            res.json(await forThisFamily(req, result.rows, { courseKey: 'course' }));
        } catch (error) {
            console.error('Error fetching grade exams:', error);
            res.status(500).json({ message: 'Server error fetching grade exams.' });
        }
    });

    app.post('/api/grade-exams', ensureAdmin, async (req, res) => {
        try {
            const { exam_name, course, exam_date, exam_time, location, syllabus, recipient_ids } = req.body;
            const result = await pool.query(
                `INSERT INTO grade_exams (exam_name, course, exam_date, exam_time, location, syllabus, recipient_ids)
                 VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
                [exam_name, course, exam_date, exam_time, location, syllabus, recipient_ids || []]
            );
            res.status(201).json(result.rows[0]);

            // Send grade exam notification emails (fire-and-forget)
            (async () => {
                try {
                    const users = (recipient_ids && recipient_ids.length > 0)
                        ? await getUsersByIds(recipient_ids)
                        : await getActiveUsers();
                    const msg = `A grade exam has been scheduled!\n\n📋 Exam: ${exam_name}\n📚 Course: ${course || 'Not specified'}\n📅 Date: ${exam_date || 'To be announced'}\n🕐 Time: ${exam_time || 'To be announced'}\n📍 Location: ${location || 'To be announced'}\n\n${syllabus ? `📖 Syllabus:\n${syllabus}` : ''}\n\nPlease prepare accordingly. Log in to your portal for more details.\n\nBest regards,\nNadanaloga Academy Team`;
                    for (const user of users) {
                        sendEmailBackground(user.email, user.name, `Grade Exam Scheduled - ${exam_name}`, msg);
                        createNotificationForUser(user.id, 'Grade Exam', `Grade exam "${exam_name}" scheduled for ${exam_date || 'TBA'}.`, 'Info');
                    }
                    console.log(`[GradeExam] Sent emails to ${users.length} users for "${exam_name}"`);
                } catch (e) {
                    console.error('[GradeExam] Error sending emails:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating grade exam:', error);
            res.status(500).json({ message: 'Server error creating grade exam.' });
        }
    });

    app.put('/api/grade-exams/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const row = await updateSentColumns('grade_exams', id, req.body || {}, ['exam_name', 'course', 'exam_date', 'exam_time', 'location', 'syllabus', 'recipient_ids']);
            const result = { rows: row ? [row] : [] };
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Grade exam not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating grade exam:', error);
            res.status(500).json({ message: 'Server error updating grade exam.' });
        }
    });

    app.delete('/api/grade-exams/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM grade_exams WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Grade exam not found' });
            }
            res.json({ message: 'Grade exam deleted successfully' });
        } catch (error) {
            console.error('Error deleting grade exam:', error);
            res.status(500).json({ message: 'Server error deleting grade exam.' });
        }
    });

    // --- Book Materials API Endpoints ---
    app.get('/api/book-materials', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM book_materials ORDER BY created_at DESC');
            res.json(await forThisFamily(req, result.rows, { courseKey: 'course' }));
        } catch (error) {
            console.error('Error fetching book materials:', error);
            res.status(500).json({ message: 'Server error fetching book materials.' });
        }
    });

    app.post('/api/book-materials', ensureAdmin, async (req, res) => {
        try {
            const { title, description, course, file_url, file_type, recipient_ids } = req.body;
            const result = await pool.query(
                `INSERT INTO book_materials (title, description, course, file_url, file_type, recipient_ids)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
                [title, description, course, file_url, file_type, recipient_ids || []]
            );
            res.status(201).json(result.rows[0]);

            // Send book materials emails (fire-and-forget)
            (async () => {
                try {
                    const users = (recipient_ids && recipient_ids.length > 0)
                        ? await getUsersByIds(recipient_ids)
                        : await getActiveUsers();
                    const msg = `New study material is now available!\n\n📖 Title: ${title}\n📚 Course: ${course || 'General'}\n\n${description ? `📝 Description:\n${description}` : ''}\n\nLog in to your portal to access the material.\n\nBest regards,\nNadanaloga Academy Team`;
                    for (const user of users) {
                        sendEmailBackground(user.email, user.name, `New Study Material - ${title}`, msg);
                        createNotificationForUser(user.id, 'New Material', `New study material available: "${title}".`, 'Info');
                    }
                    console.log(`[Materials] Sent emails to ${users.length} users for "${title}"`);
                } catch (e) {
                    console.error('[Materials] Error sending emails:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating book material:', error);
            res.status(500).json({ message: 'Server error creating book material.' });
        }
    });

    app.put('/api/book-materials/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const row = await updateSentColumns('book_materials', id, req.body || {}, ['title', 'description', 'course', 'file_url', 'file_type', 'recipient_ids']);
            const result = { rows: row ? [row] : [] };
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Book material not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating book material:', error);
            res.status(500).json({ message: 'Server error updating book material.' });
        }
    });

    app.delete('/api/book-materials/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM book_materials WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Book material not found' });
            }
            res.json({ message: 'Book material deleted successfully' });
        } catch (error) {
            console.error('Error deleting book material:', error);
            res.status(500).json({ message: 'Server error deleting book material.' });
        }
    });

    // --- Notice API Endpoints ---
    app.get('/api/notices', async (req, res) => {
        try {
            const result = await pool.query('SELECT * FROM notices ORDER BY created_at DESC');
            // Families don't see a notice past its expiry date; admins still do.
            const role = String(req.session && req.session.user && req.session.user.role || '').toLowerCase();
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const live = role === 'admin' ? result.rows
                : result.rows.filter(n => !n.expiry_date || new Date(n.expiry_date) >= today);
            res.json(await forThisFamily(req, live));
        } catch (error) {
            console.error('Error fetching notices:', error);
            res.status(500).json({ message: 'Server error fetching notices.' });
        }
    });

    app.post('/api/notices', ensureAdmin, async (req, res) => {
        try {
            const { title, content, priority, expiry_date, recipient_ids, image_url } = req.body;
            const result = await pool.query(
                `INSERT INTO notices (title, content, priority, expiry_date, recipient_ids, image_url)
                 VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
                [title, content, priority || 'normal', expiry_date, recipient_ids || [], image_url || null]
            );
            res.status(201).json(result.rows[0]);

            // Send notice emails (fire-and-forget)
            (async () => {
                try {
                    const users = (recipient_ids && recipient_ids.length > 0)
                        ? await getUsersByIds(recipient_ids)
                        : await getActiveUsers();
                    const priorityEmoji = priority === 'high' ? '🚨' : priority === 'medium' ? '⚠️' : 'ℹ️';
                    const msg = `${priorityEmoji} Important Notice\n\n📢 ${title}\n\n${content}\n\n${expiry_date ? `⏰ Valid until: ${expiry_date}` : ''}\n\nPlease take note and log in to your portal for any required actions.\n\nBest regards,\nNadanaloga Academy Team`;
                    for (const user of users) {
                        sendEmailBackground(user.email, user.name, `Notice - ${title}`, msg);
                        createNotificationForUser(user.id, 'New Notice', `${priorityEmoji} ${title}`, 'Info', null, pictureLink(image_url));
                    }
                    console.log(`[Notice] Sent notice emails to ${users.length} users for "${title}"`);
                } catch (e) {
                    console.error('[Notice] Error sending notice emails:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating notice:', error);
            res.status(500).json({ message: 'Server error creating notice.' });
        }
    });

    app.put('/api/notices/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const row = await updateSentColumns('notices', id, req.body || {}, ['title', 'content', 'priority', 'expiry_date', 'recipient_ids', 'image_url', 'is_active']);
            const result = { rows: row ? [row] : [] };
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Notice not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error updating notice:', error);
            res.status(500).json({ message: 'Server error updating notice.' });
        }
    });

    app.delete('/api/notices/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM notices WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Notice not found' });
            }
            res.json({ message: 'Notice deleted successfully' });
        } catch (error) {
            console.error('Error deleting notice:', error);
            res.status(500).json({ message: 'Server error deleting notice.' });
        }
    });

    // --- Event Response API Endpoints ---
    // Who answered an event: admin only (it lists names). Families use the
    // /user/:userId route for their own answer.
    app.get('/api/event-responses/:eventId', ensureAdmin, async (req, res) => {
        try {
            const { eventId } = req.params;
            const result = await pool.query(
                'SELECT * FROM event_responses WHERE event_id = $1',
                [eventId]
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching event responses:', error);
            res.status(500).json({ message: 'Server error fetching event responses.' });
        }
    });

    // Counts per response plus who answered what (events page summary).
    app.get('/api/event-responses/:eventId/stats', ensureAdmin, async (req, res) => {
        try {
            const { eventId } = req.params;
            const result = await pool.query(
                `SELECT r.response, u.id, u.name, u.email
                 FROM event_responses r
                 LEFT JOIN users u ON u.id = r.user_id
                 WHERE r.event_id = $1`,
                [eventId]
            );
            const bucket = (name) => result.rows
                .filter(r => String(r.response || '').toLowerCase() === name)
                .map(r => ({ id: String(r.id), name: r.name || '', email: r.email || '' }));
            const accepted = bucket('accepted');
            const declined = bucket('declined');
            const maybe = bucket('maybe');
            res.json({
                accepted: accepted.length,
                declined: declined.length,
                maybe: maybe.length,
                total: result.rows.length,
                acceptedUsers: accepted,
                declinedUsers: declined,
                maybeUsers: maybe,
            });
        } catch (error) {
            console.error('Error fetching event response stats:', error);
            res.status(500).json({ message: 'Server error fetching event response stats.' });
        }
    });

    app.get('/api/event-responses/:eventId/user/:userId', ensureAuthenticated, async (req, res) => {
        const me = req.session.user;
        if (String(me.role || '').toLowerCase() !== 'admin') {
            const { memberIds } = await householdFor(req);
            if (![Number(me.id), ...memberIds.map(Number)].includes(Number(req.params.userId))) {
                return res.status(403).json({ message: 'Not allowed.' });
            }
        }
        try {
            const { eventId, userId } = req.params;
            const result = await pool.query(
                'SELECT response, response_message FROM event_responses WHERE event_id = $1 AND user_id = $2',
                [eventId, userId]
            );
            if (result.rows.length === 0) {
                return res.json(null);
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error fetching event response:', error);
            res.status(500).json({ message: 'Server error fetching event response.' });
        }
    });

    app.post('/api/event-responses', ensureAuthenticated, async (req, res) => {
        try {
            const { event_id, response, response_message } = req.body;
            // Answer for yourself or someone in your household, not anyone.
            const me = req.session.user;
            let user_id = Number(req.body.user_id || me.id);
            if (String(me.role || '').toLowerCase() !== 'admin') {
                const { memberIds } = await householdFor(req);
                if (![Number(me.id), ...memberIds.map(Number)].includes(user_id)) user_id = Number(me.id);
            }
            const result = await pool.query(
                `INSERT INTO event_responses (event_id, user_id, response, response_message)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (event_id, user_id) DO UPDATE SET
                    response = $3, response_message = $4, updated_at = NOW()
                 RETURNING *`,
                [event_id, user_id, response, response_message]
            );
            res.status(201).json(result.rows[0]);
        } catch (error) {
            console.error('Error submitting event response:', error);
            res.status(500).json({ message: 'Server error submitting response.' });
        }
    });

    // --- Event Notification API Endpoints ---
    app.get('/api/event-notifications/:userId', async (req, res) => {
        try {
            const { userId } = req.params;
            const result = await pool.query(
                `SELECT en.*, e.title as event_title, e.event_date, e.location
                 FROM event_notifications en
                 JOIN events e ON en.event_id = e.id
                 WHERE en.user_id = $1
                 ORDER BY en.created_at DESC`,
                [userId]
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching event notifications:', error);
            res.status(500).json({ message: 'Server error fetching event notifications.' });
        }
    });

    app.put('/api/event-notifications/:id/mark-read', async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query(
                'UPDATE event_notifications SET is_read = true WHERE id = $1 RETURNING *',
                [id]
            );
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Event notification not found' });
            }
            res.json(result.rows[0]);
        } catch (error) {
            console.error('Error marking event notification as read:', error);
            res.status(500).json({ message: 'Server error updating event notification.' });
        }
    });

    // --- Location Management API Endpoints ---
    app.post('/api/locations', ensureAdmin, async (req, res) => {
        try {
            const { name, address, city, state, postal_code, country, phone, email, is_active } = req.body;
            const result = await pool.query(
                `INSERT INTO locations (name, address, city, state, postal_code, country, phone, email, is_active)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
                [name, address, city, state, postal_code, country, phone, email, is_active !== false]
            );
            res.status(201).json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'New Location',
                            `New location added: "${name}".`,
                            'Info'
                        );
                    }
                    console.log(`[Location] Notified ${users.length} users for new location "${name}"`);
                } catch (e) {
                    console.error('[Location] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error creating location:', error);
            res.status(500).json({ message: 'Server error creating location.' });
        }
    });

    app.put('/api/locations/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const row = await updateSentColumns('locations', id, req.body || {}, ['name', 'address', 'city', 'state', 'postal_code', 'country', 'phone', 'email', 'is_active']);
            const result = { rows: row ? [row] : [] };
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Location not found' });
            }
            res.json(result.rows[0]);

            // Notify active users (fire-and-forget)
            (async () => {
                try {
                    const users = await getActiveUsers();
                    for (const user of users) {
                        createNotificationForUser(
                            user.id,
                            'Location Updated',
                            `Location updated: "${name}".`,
                            'Info'
                        );
                    }
                    console.log(`[Location] Notified ${users.length} users for location update "${name}"`);
                } catch (e) {
                    console.error('[Location] Error sending notifications:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error updating location:', error);
            res.status(500).json({ message: 'Server error updating location.' });
        }
    });

    app.delete('/api/locations/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM locations WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) {
                return res.status(404).json({ message: 'Location not found' });
            }
            res.json({ message: 'Location deleted successfully' });
        } catch (error) {
            console.error('Error deleting location:', error);
            res.status(500).json({ message: 'Server error deleting location.' });
        }
    });

    // --- Razorpay online payments (auto-confirmed, no manual verification) ---
    const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
    const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';
    const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    // Boolean, not the truthy string: this value is serialised to the app as
    // online_payments_enabled, and '' would read as "not false" there.
    const razorpayConfigured = () => Boolean(RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET);
    // RAZORPAY_UPI_ONLY=true: checkout shows ONLY UPI, with Google Pay and PhonePe
    // as the apps. Off by default: switch it on only after UPI is enabled on the
    // Razorpay account, or checkout would have no way to pay at all.
    const RAZORPAY_UPI_ONLY = String(process.env.RAZORPAY_UPI_ONLY || '').toLowerCase() === 'true';
    const RAZORPAY_API_BASE = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com';

    // Mark an invoice paid from a verified Razorpay payment + notify (idempotent).
    // ======================= Fee ledger core =======================
    // invoice_payments is the single ledger. recordPayments() is the ONLY way a
    // bill becomes paid (cash at the office, Razorpay, approved proof) and
    // reverseReceipt() the only way to undo one — so the app, the reports and
    // the cash drawer can never disagree.
    const isRealEmail = (e) => !!e && String(e).includes('@') && !String(e).toLowerCase().endsWith('.nadanaloga.local');
    const inr = (n) => `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;
    const istDateTime = (d) => new Date(d || Date.now()).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    const methodLabel = (method, collectedByName) => {
        const m = String(method || '').toLowerCase();
        if (m === 'cash') return `Cash (collected at the office${collectedByName ? ` by ${collectedByName}` : ''})`;
        if (m === 'razorpay') return 'Online (UPI via Razorpay)';
        return method || 'Payment';
    };
    const ledgerError = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
    const sendLedgerError = (res, e, fallback) => {
        if (e && e.status) return res.status(e.status).json({ message: e.message });
        console.error(`[Ledger] ${fallback}`, e);
        return res.status(500).json({ message: fallback });
    };

    // Who hears about a student's fees: the linked parent, else the adult on the
    // same phone number, else the student. In-app/push go to the first of those;
    // email goes to the first with a REAL address — never a child placeholder
    // (…@child.nadanaloga.local), which silently lost every receipt before.
    const resolveFeeContact = async (studentId) => {
        const s = (await pool.query(
            'SELECT id, name, email, parent_id, contact_number FROM users WHERE id = $1', [studentId]
        )).rows[0];
        if (!s) return null;
        const candidates = [];
        if (s.parent_id) {
            const p = (await pool.query(
                'SELECT id, name, email FROM users WHERE id = $1 AND is_deleted = false', [s.parent_id]
            )).rows[0];
            if (p) candidates.push(p);
        }
        const digits = String(s.contact_number || '').replace(/\D/g, '');
        if (digits.length >= 7) {
            const adult = (await pool.query(
                `SELECT id, name, email FROM users
                 WHERE ${phoneMatchSql('$1')} AND is_deleted = false AND parent_id IS NULL AND id <> $2
                   AND COALESCE(email, '') NOT ILIKE '%.nadanaloga.local'
                 ORDER BY CASE WHEN LOWER(TRIM(role)) IN ('parent', 'teacher', 'admin') THEN 0 ELSE 1 END, id
                 LIMIT 1`, [digits, s.id]
            )).rows[0];
            if (adult) candidates.push(adult);
        }
        candidates.push(s);
        const target = candidates[0];
        const mailTo = candidates.find(c => isRealEmail(c.email));
        return {
            userId: target.id,
            name: target.name,
            email: mailTo ? mailTo.email : null,
            emailName: mailTo ? mailTo.name : target.name,
        };
    };

    // One message per family per receipt: email + in-app notification + push.
    const sendReceiptNotifications = async (kind, receipt) => {
        const byContact = new Map();
        for (const line of receipt.lines) {
            const c = await resolveFeeContact(line.studentId);
            if (!c) continue;
            if (!byContact.has(c.userId)) byContact.set(c.userId, { contact: c, lines: [] });
            byContact.get(c.userId).lines.push(line);
        }
        for (const { contact, lines } of byContact.values()) {
            const total = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
            const cur = lines[0]?.currency || 'INR';
            const who = [...new Set(lines.map(l => l.studentName))].join(', ');
            const detail = lines
                .map(l => `  • ${l.studentName} – ${l.courseName || 'Fees'} · ${l.billingPeriod || ''} · ${money(l.amount, l.currency)}`)
                .join('\n');
            let title, message, subject, body;
            if (kind === 'reversed') {
                title = 'Payment reversed';
                message = `Receipt ${receipt.receiptNumber} (${money(total, cur)}) for ${who} was reversed: ${receipt.reason}. This amount is due again.`;
                subject = `Receipt ${receipt.receiptNumber} reversed`;
                body = `Dear ${contact.emailName},\n\n`
                    + `Receipt ${receipt.receiptNumber} has been reversed by the academy.\n\n`
                    + `Reason   : ${receipt.reason}\nDate     : ${istDateTime(receipt.reversedAt)}\n\n`
                    + `Bills that are due again:\n${detail}\n\nAmount due: ${money(total, cur)}\n\n`
                    + `If you have any questions, please contact the office.\n\nRegards,\nNadanaloga Fine Arts Academy`;
            } else {
                title = 'Payment received ✅';
                message = `${money(total, cur)} received for ${who}. Receipt ${receipt.receiptNumber}.`;
                subject = `Payment received – Receipt ${receipt.receiptNumber}`;
                body = `Dear ${contact.emailName},\n\n`
                    + `We have received your fee payment. Thank you!\n\n`
                    + `Receipt number : ${receipt.receiptNumber}\n`
                    + `Date & time    : ${istDateTime(receipt.paidAt)}\n`
                    + `Paid by        : ${methodLabel(receipt.method, receipt.collectedByName)}\n\n`
                    + `Details:\n${detail}\n\nTotal paid: ${money(total, cur)}\n\n`
                    + `You can see this payment anytime in the Nadanaloga app under Fees.\n\n`
                    + `Regards,\nNadanaloga Fine Arts Academy`;
            }
            createNotificationForUser(contact.userId, title, message, kind === 'reversed' ? 'Warning' : 'Success', 'fees.payment_received');
            if (contact.email) sendEmailBackground(contact.email, contact.emailName, subject, body, 'fees.payment_received');
        }
    };

    const studentNames = async (ids) => {
        const rows = (await pool.query(
            'SELECT id, name, display_name FROM users WHERE id = ANY($1)', [[...new Set(ids)]]
        )).rows;
        return new Map(rows.map(r => [r.id, r.display_name || r.name]));
    };

    // THE only way a bill becomes paid. One ledger row per bill, all sharing one
    // receipt number (one handover = one receipt). Row-locked in a transaction, so
    // a bill can never be paid twice (cash + online racing, or a double tap).
    // existingPaymentId: approve an uploaded proof in place instead of inserting.
    const recordPayments = async ({
        invoiceIds, method, transactionId = null, collectedBy = null, notes = null,
        existingPaymentId = null, existingByInvoice = null, notify = true,
    }) => {
        const ids = [...new Set((invoiceIds || []).map(Number).filter(Number.isInteger))];
        if (ids.length === 0) throw ledgerError(400, 'No bills selected.');
        if (existingPaymentId && ids.length !== 1) throw ledgerError(400, 'A proof covers exactly one bill.');
        // existingByInvoice: { invoiceId: paymentId } — a family's one screenshot
        // for several bills; each submitted row is approved under one receipt.
        const client = await pool.connect();
        const lines = [];
        let receiptNumber;
        try {
            await client.query('BEGIN');
            const inv = await client.query('SELECT * FROM invoices WHERE id = ANY($1) ORDER BY id FOR UPDATE', [ids]);
            if (inv.rows.length !== ids.length) throw ledgerError(404, 'One or more bills were not found.');
            const waived = inv.rows.find(r => String(r.status).toLowerCase() === 'waived');
            if (waived) throw ledgerError(409, `Bill #${waived.id} is waived (on leave): nothing to collect. Remove the adjustment first if that is wrong.`);
            const already = inv.rows.find(r => String(r.status).toLowerCase() === 'paid');
            if (already) {
                const p = (await client.query(
                    `SELECT receipt_number, payment_method, collected_by_name, paid_at FROM invoice_payments
                     WHERE invoice_id = $1 AND status = 'approved' ORDER BY id DESC LIMIT 1`, [already.id]
                )).rows[0];
                throw ledgerError(409,
                    `Already paid${p ? ` — ${methodLabel(p.payment_method, p.collected_by_name)}, receipt ${p.receipt_number}, ${istDateTime(p.paid_at)}` : ''}.`,
                    { alreadyPaid: true });
            }
            receiptNumber = (await client.query(
                `SELECT 'NDA-R-' || lpad(nextval('payment_receipt_seq')::text, 6, '0') AS r`
            )).rows[0].r;
            for (const r of inv.rows) {
                const proofRowId = existingPaymentId || (existingByInvoice && existingByInvoice[r.id]) || null;
                if (proofRowId) {
                    const upd = await client.query(
                        `UPDATE invoice_payments
                         SET status = 'approved', approved_at = NOW(), paid_at = NOW(), receipt_number = $1,
                             collected_by = $2, collected_by_name = $3, notes = COALESCE($4, notes), updated_at = NOW()
                         WHERE id = $5 AND invoice_id = $6 AND status = 'submitted' RETURNING id`,
                        [receiptNumber, collectedBy?.id || null, collectedBy?.name || null, notes, proofRowId, r.id]
                    );
                    if (upd.rows.length === 0) throw ledgerError(409, 'This payment proof was already processed.');
                } else {
                    await client.query(
                        `INSERT INTO invoice_payments (invoice_id, student_id, amount, payment_method, transaction_id,
                            payment_date, status, approved_at, paid_at, receipt_number, collected_by, collected_by_name, notes)
                         VALUES ($1, $2, $3, $4, $5, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'approved', NOW(), NOW(),
                            $6, $7, $8, $9)`,
                        [r.id, r.student_id, r.amount, method, transactionId, receiptNumber,
                            collectedBy?.id || null, collectedBy?.name || null, notes]
                    );
                }
                await client.query(
                    `UPDATE invoices SET status = 'paid', payment_details = $1, updated_at = NOW() WHERE id = $2`,
                    [{
                        payment_method: method, transaction_id: transactionId, receipt_number: receiptNumber,
                        collected_by: collectedBy?.name || null, payment_status: 'approved',
                        payment_date: new Date().toISOString().slice(0, 10),
                    }, r.id]
                );
                lines.push({
                    invoiceId: r.id, studentId: r.student_id, courseName: r.course_name, currency: r.currency || 'INR',
                    billingPeriod: r.billing_period, amount: Number(r.amount),
                });
            }
            // A screenshot the family sent for a bill now paid another way
            // (cash, or a screenshot the admin recorded) is closed, so it does
            // not wait in "Payments to verify" for ever.
            await client.query(
                `UPDATE invoice_payments SET status = 'superseded', updated_at = NOW(),
                        notes = COALESCE(notes || ' · ', '') || 'Bill paid another way (' || $2 || ')'
                  WHERE invoice_id = ANY($1::int[]) AND status = 'submitted'`,
                [ids, receiptNumber]);
            await client.query('COMMIT');
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
        const names = await studentNames(lines.map(l => l.studentId));
        lines.forEach(l => { l.studentName = names.get(l.studentId) || 'Student'; });
        const receipt = {
            receiptNumber, method, transactionId, paidAt: new Date(),
            collectedByName: collectedBy?.name || null, lines,
            total: lines.reduce((s, l) => s + l.amount, 0),
        };
        if (notify) sendReceiptNotifications('paid', receipt).catch(e => console.error('[Ledger] notify failed:', e.message));
        console.log(`[Ledger] ${receiptNumber}: ${method} ${inr(receipt.total)} for bill(s) ${ids.join(', ')}${collectedBy ? ` by ${collectedBy.name}` : ''}`);
        return receipt;
    };

    // Undo a whole receipt (admin only, reason required). Never deletes: the rows
    // are marked reversed with who/when/why, the bills go back to pending, and the
    // family is told. Reversed rows drop out of every 'approved' total.
    const reverseReceipt = async ({ receiptNumber, reason, reversedBy }) => {
        const why = String(reason || '').trim();
        if (!why) throw ledgerError(400, 'A reason is required to reverse a receipt.');
        const client = await pool.connect();
        let live;
        try {
            await client.query('BEGIN');
            const rows = (await client.query(
                'SELECT * FROM invoice_payments WHERE receipt_number = $1 ORDER BY id FOR UPDATE', [receiptNumber]
            )).rows;
            if (rows.length === 0) throw ledgerError(404, 'Receipt not found.');
            live = rows.filter(r => r.status === 'approved');
            if (live.length === 0) throw ledgerError(409, 'This receipt has already been reversed.');
            await client.query(
                `UPDATE invoice_payments SET status = 'reversed', reversed_at = NOW(), reversed_by = $1,
                    reversed_by_name = $2, reversal_reason = $3, updated_at = NOW()
                 WHERE receipt_number = $4 AND status = 'approved'`,
                [reversedBy?.id || null, reversedBy?.name || null, why, receiptNumber]
            );
            await client.query(
                `UPDATE invoices SET status = 'pending', payment_details = NULL, updated_at = NOW() WHERE id = ANY($1)`,
                [live.map(r => r.invoice_id)]
            );
            await client.query('COMMIT');
        } catch (e) {
            await client.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
        const inv = (await pool.query(
            'SELECT id, student_id, course_name, billing_period, amount FROM invoices WHERE id = ANY($1)',
            [live.map(r => r.invoice_id)]
        )).rows;
        const names = await studentNames(inv.map(i => i.student_id));
        const receipt = {
            receiptNumber, reason: why, reversedAt: new Date(), reversedByName: reversedBy?.name || null,
            lines: inv.map(i => ({
                invoiceId: i.id, studentId: i.student_id, studentName: names.get(i.student_id) || 'Student',
                courseName: i.course_name, billingPeriod: i.billing_period, amount: Number(i.amount),
            })),
        };
        receipt.total = receipt.lines.reduce((s, l) => s + l.amount, 0);
        sendReceiptNotifications('reversed', receipt).catch(e => console.error('[Ledger] reversal notify failed:', e.message));
        console.log(`[Ledger] ${receiptNumber} REVERSED by ${reversedBy?.name || '?'}: ${why}`);
        return receipt;
    };

    // Razorpay confirmation (both the checkout callback and the webhook call this;
    // whichever arrives second is a no-op).
    const markInvoicePaidFromRazorpay = async (invoiceId, paymentId, amountPaise) => {
        const dup = await pool.query(
            `SELECT id FROM invoice_payments WHERE transaction_id = $1 AND payment_method = 'Razorpay'
               AND status IN ('approved', 'needs_refund') LIMIT 1`, [paymentId]
        );
        if (dup.rows.length > 0) return;
        const invoice = (await pool.query('SELECT * FROM invoices WHERE id = $1', [invoiceId])).rows[0];
        if (!invoice) return;
        let receipt;
        try {
            receipt = await recordPayments({ invoiceIds: [invoiceId], method: 'Razorpay', transactionId: paymentId });
        } catch (e) {
            if (e && e.alreadyPaid) {
                // Money arrived online for a bill that was already paid (e.g. cash at
                // the office moments earlier). Keep a NON-counting record and ask the
                // admin to refund — never silently count it twice.
                await pool.query(
                    `INSERT INTO invoice_payments (invoice_id, student_id, amount, payment_method, transaction_id,
                        payment_date, status, notes)
                     VALUES ($1, $2, $3, 'Razorpay', $4, (NOW() AT TIME ZONE 'Asia/Kolkata')::date, 'needs_refund', $5)`,
                    [invoiceId, invoice.student_id, amountPaise != null ? amountPaise / 100 : invoice.amount, paymentId,
                        'Bill was already paid — refund this online payment from the Razorpay dashboard']
                ).catch(err => console.error('[Razorpay] needs_refund record failed:', err.message));
                sendEmailBackground(ADMIN_NOTIFY_EMAIL, 'Admin', `Refund needed – bill #${invoiceId} paid twice`,
                    `An online payment (${paymentId}) arrived for bill #${invoiceId} (${invoice.course_name || 'fees'}, ${invoice.billing_period || ''}), `
                    + `which was already paid.\n\nPlease refund this payment from the Razorpay dashboard.`);
                return;
            }
            if (e && e.code === '23505') return; // raced with the other confirmation — already recorded
            throw e;
        }
        // Admin alerts (the family's receipt is sent by recordPayments).
        (async () => {
            try {
                const who = receipt.lines.map(l => l.studentName).join(', ');
                const adminMsg = `${who} paid ${money(receipt.total, receipt.lines[0]?.currency)} online (${invoice.course_name || 'fees'}). Receipt ${receipt.receiptNumber}.`;
                for (const admin of await getActiveAdmins()) {
                    createNotificationForUser(admin.id, 'Fee Payment Received', adminMsg, 'Success');
                }
                notifyAdminWhatsApp(who, money(receipt.total, receipt.lines[0]?.currency), paymentId, invoiceId);
            } catch (e) { console.error('[Razorpay] admin notify error:', e.message); }
        })();
    };

    // Create a Razorpay order for an invoice; the app opens checkout with it.
    app.post('/api/invoices/:id/razorpay-order', ensureAuthenticated, async (req, res) => {
        try {
            if (!razorpayConfigured()) {
                return res.status(503).json({ message: 'Online payments are not configured yet.' });
            }
            const { id } = req.params;
            const invRes = await pool.query('SELECT * FROM invoices WHERE id = $1', [id]);
            if (invRes.rows.length === 0) return res.status(404).json({ message: 'Invoice not found' });
            const invoice = invRes.rows[0];

            const user = req.session.user;
            const isAdminUser = (user?.role && user.role.toLowerCase() === 'admin') || user?.is_super_admin === true;
            // Anyone in the household may pay for any of its students (a parent
            // paying a child's invoice), not only the invoice's own account.
            const { studentIds: householdStudentIds } = await householdFor(req);
            if (!isAdminUser && !householdStudentIds.map(Number).includes(Number(invoice.student_id))) {
                return res.status(403).json({ message: 'Forbidden.' });
            }
            if (invoice.status === 'paid') return res.status(400).json({ message: 'Invoice already paid.' });

            const amountPaise = Math.round(Number(invoice.amount) * 100);
            const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
            const rpRes = await fetch(`${RAZORPAY_API_BASE}/v1/orders`, {
                method: 'POST',
                headers: { 'Authorization': `Basic ${auth}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    amount: amountPaise,
                    currency: invoice.currency || 'INR',
                    receipt: `invoice_${id}`,
                    notes: { invoice_id: String(id), student_id: String(invoice.student_id || '') }
                })
            });
            const order = await rpRes.json();
            if (!rpRes.ok) {
                console.error('[Razorpay] order creation failed:', order);
                return res.status(502).json({ message: 'Could not create payment order.' });
            }
            res.json({
                order_id: order.id,
                amount: amountPaise,
                currency: invoice.currency || 'INR',
                key_id: RAZORPAY_KEY_ID,
                invoice_id: Number(id),
                name: 'Nadanaloga Academy',
                description: invoice.course_name || 'Fee payment',
                prefill: { name: user?.name || '', email: user?.email || '', contact: user?.contact_number || '' },
                // Merged into Razorpay's checkout options by the web and mobile apps,
                // so payment rules change here without shipping a new app.
                // notes: carried onto the PAYMENT too, so the webhook can always find
                // the bill (order notes alone aren't on every payment event).
                checkout: {
                    notes: { invoice_id: String(id), student_id: String(invoice.student_id || '') },
                    ...(RAZORPAY_UPI_ONLY && String(invoice.currency || 'INR').toUpperCase() === 'INR' ? {
                        method: { upi: true, card: false, netbanking: false, wallet: false, emi: false, paylater: false },
                        config: {
                            display: {
                                blocks: {
                                    upi: {
                                        name: 'Pay using Google Pay or PhonePe',
                                        instruments: [{ method: 'upi', flows: ['intent', 'qr', 'collect'], apps: ['google_pay', 'phonepe'] }],
                                    },
                                },
                                sequence: ['block.upi'],
                                preferences: { show_default_blocks: false },
                            },
                        },
                    } : {}),
                },
            });
        } catch (error) {
            console.error('Error creating Razorpay order:', error);
            res.status(500).json({ message: 'Server error creating payment order.' });
        }
    });

    // Verify a checkout result from the app (instant confirmation path).
    app.post('/api/razorpay/verify-payment', ensureAuthenticated, async (req, res) => {
        try {
            if (!razorpayConfigured()) return res.status(503).json({ message: 'Online payments not configured.' });
            const { razorpay_order_id, razorpay_payment_id, razorpay_signature, invoice_id } = req.body;
            if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
                return res.status(400).json({ message: 'Missing payment verification fields.' });
            }
            const expected = crypto.createHmac('sha256', RAZORPAY_KEY_SECRET)
                .update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
            if (expected !== razorpay_signature) {
                return res.status(400).json({ message: 'Payment signature verification failed.' });
            }
            if (invoice_id) await markInvoicePaidFromRazorpay(Number(invoice_id), razorpay_payment_id, null);
            res.json({ message: 'Payment verified.', verified: true });
        } catch (error) {
            console.error('Error verifying Razorpay payment:', error);
            res.status(500).json({ message: 'Server error verifying payment.' });
        }
    });

    // Razorpay webhook — the authoritative confirmation (server-to-server).
    app.post('/api/razorpay/webhook', async (req, res) => {
        try {
            if (!RAZORPAY_WEBHOOK_SECRET) return res.status(503).end();
            const signature = req.headers['x-razorpay-signature'];
            const expected = crypto.createHmac('sha256', RAZORPAY_WEBHOOK_SECRET)
                .update(req.rawBody || Buffer.from('')).digest('hex');
            if (signature !== expected) {
                console.warn('[Razorpay] webhook signature mismatch');
                return res.status(400).end();
            }
            const event = req.body?.event;
            const entity = req.body?.payload?.payment?.entity || req.body?.payload?.order?.entity;
            if (event === 'payment.captured' || event === 'order.paid') {
                const paymentId = req.body?.payload?.payment?.entity?.id;
                const amount = req.body?.payload?.payment?.entity?.amount;
                const invoiceId = entity?.notes?.invoice_id ||
                    req.body?.payload?.order?.entity?.notes?.invoice_id;
                if (invoiceId) await markInvoicePaidFromRazorpay(Number(invoiceId), paymentId, amount);
            }
            res.status(200).json({ received: true });
        } catch (error) {
            console.error('Razorpay webhook error:', error);
            res.status(500).end();
        }
    });

    // Combined family fee summary for the logged-in parent/student: the
    // total unpaid across all their students, plus a per-student split.
    app.get('/api/parent/fee-summary', ensureAuthenticated, async (req, res) => {
        try {
            // Every student in the household (all accounts sharing the phone + children).
            const { studentIds, nameById } = await householdFor(req);
            if (studentIds.length === 0) {
                return res.json({ students: [], total_due: 0, count: 0 });
            }

            const invRes = await pool.query(
                `SELECT * FROM invoices WHERE student_id = ANY($1) AND status IN ('pending', 'overdue')
                 ORDER BY due_date NULLS LAST, id`,
                [studentIds]
            );
            const byStudent = {};
            for (const inv of invRes.rows) {
                const sid = inv.student_id;
                if (!byStudent[sid]) {
                    byStudent[sid] = { student_id: sid, student_name: nameById[sid] || 'Student', invoices: [], total: 0 };
                }
                byStudent[sid].invoices.push(inv);
                byStudent[sid].total += Number(inv.amount || 0);
            }
            const students = Object.values(byStudent).filter((s) => s.invoices.length > 0);
            const totalDue = students.reduce((sum, s) => sum + s.total, 0);
            res.json({ students, total_due: totalDue, count: students.length });
        } catch (error) {
            console.error('Error building family fee summary:', error);
            res.status(500).json({ message: 'Server error building fee summary.' });
        }
    });

    // --- Reports (admin/superadmin, filterable, CSV-downloadable) ---
    const csvEscape = (v) => {
        if (v === null || v === undefined) return '';
        const s = String(v);
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const buildCsv = (columns, rows) => {
        const header = columns.map((c) => csvEscape(c.label)).join(',');
        const body = rows
            .map((r) => columns.map((c) => csvEscape(r[c.key])).join(','))
            .join('\n');
        return header + '\n' + body;
    };
    const sendReport = (res, filename, columns, rows, extra, format) => {
        if (String(format || '').toLowerCase() === 'csv') {
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
            return res.send(buildCsv(columns, rows));
        }
        res.json({ rows, count: rows.length, ...extra });
    };

    // Fee collections (approved payments) in a date range.
    app.get('/api/reports/collections', ensureAdmin, async (req, res) => {
        try {
            const { from, to, method, format } = req.query;
            const params = [];
            let where = "WHERE ip.status = 'approved'";
            if (from) { params.push(from); where += ` AND ip.payment_date >= $${params.length}`; }
            if (to) { params.push(to); where += ` AND ip.payment_date <= $${params.length}`; }
            if (method) { params.push(method); where += ` AND ip.payment_method = $${params.length}`; }
            const result = await pool.query(
                `SELECT to_char(ip.payment_date, 'YYYY-MM-DD') AS date, u.name AS student, i.course_name AS course,
                        ip.amount, ip.payment_method AS method, ip.transaction_id AS txn
                 FROM invoice_payments ip
                 LEFT JOIN invoices i ON ip.invoice_id = i.id
                 LEFT JOIN users u ON ip.student_id = u.id
                 ${where} ORDER BY ip.payment_date DESC NULLS LAST, ip.id DESC`, params
            );
            const total = result.rows.reduce((s, r) => s + Number(r.amount || 0), 0);
            const columns = [
                { key: 'date', label: 'Date' }, { key: 'student', label: 'Student' },
                { key: 'course', label: 'Course/Grade' }, { key: 'amount', label: 'Amount' },
                { key: 'method', label: 'Method' }, { key: 'txn', label: 'Transaction ID' },
            ];
            sendReport(res, `collections_${from || 'all'}_${to || 'all'}`, columns, result.rows, { total }, format);
        } catch (error) {
            console.error('Error building collections report:', error);
            res.status(500).json({ message: 'Server error building report.' });
        }
    });

    // Outstanding fees (unpaid/overdue invoices).
    app.get('/api/reports/outstanding', ensureAdmin, async (req, res) => {
        try {
            const { status, billing_period, format } = req.query;
            const params = [];
            let where = "WHERE i.status IN ('pending', 'overdue')";
            if (status) { params.push(status); where += ` AND i.status = $${params.length}`; }
            if (billing_period) { params.push(billing_period); where += ` AND i.billing_period = $${params.length}`; }
            const result = await pool.query(
                `SELECT u.name AS student, u.contact_number AS phone, i.course_name AS course,
                        i.amount, i.status, i.billing_period, to_char(i.due_date, 'YYYY-MM-DD') AS due
                 FROM invoices i LEFT JOIN users u ON i.student_id = u.id
                 ${where} ORDER BY i.due_date NULLS LAST, u.name`, params
            );
            const total = result.rows.reduce((s, r) => s + Number(r.amount || 0), 0);
            const columns = [
                { key: 'student', label: 'Student' }, { key: 'phone', label: 'Phone' },
                { key: 'course', label: 'Course/Grade' }, { key: 'amount', label: 'Amount' },
                { key: 'status', label: 'Status' }, { key: 'billing_period', label: 'Period' },
                { key: 'due', label: 'Due Date' },
            ];
            sendReport(res, 'outstanding_fees', columns, result.rows, { total }, format);
        } catch (error) {
            console.error('Error building outstanding report:', error);
            res.status(500).json({ message: 'Server error building report.' });
        }
    });

    // Student roster with grade + courses.
    app.get('/api/reports/students', ensureAdmin, async (req, res) => {
        try {
            const { status, format } = req.query;
            const params = [];
            let where = "WHERE LOWER(u.role) = 'student' AND u.is_deleted = false";
            if (status) { params.push(String(status).toLowerCase()); where += ` AND LOWER(u.status) = $${params.length}`; }
            const result = await pool.query(
                `SELECT u.id, u.parent_id, u.name AS student, u.email, u.contact_number AS phone, u.courses,
                        u.father_name AS parent,
                        COALESCE(string_agg(DISTINCT c.name || ' - ' || g.name, ', '), '') AS grades,
                        to_char(COALESCE(u.date_of_joining, u.created_at), 'YYYY-MM-DD') AS joined, u.status
                 FROM users u
                 LEFT JOIN student_course_grades scg ON scg.student_id = u.id
                 LEFT JOIN courses c ON scg.course_id = c.id
                 LEFT JOIN grades g ON scg.grade_id = g.id
                 ${where}
                 GROUP BY u.id ORDER BY u.name`, params
            );
            // Children carry a stand-in login address; show the family's real one.
            const withEmail = await attachContactEmails(result.rows.map(r => ({ ...r, contact_number: r.phone })));
            const rows = withEmail.map(({ id, parent_id, contact_number, contact_email, ...r }) => ({
                ...r,
                email: contact_email || '',
                courses: Array.isArray(safeJsonArray(r.courses)) ? safeJsonArray(r.courses).join(', ') : '',
            }));
            const columns = [
                { key: 'student', label: 'Student' }, { key: 'parent', label: 'Parent' }, { key: 'email', label: 'Email' },
                { key: 'phone', label: 'Phone' }, { key: 'courses', label: 'Courses' },
                { key: 'grades', label: 'Grades' }, { key: 'joined', label: 'Joined' },
                { key: 'status', label: 'Status' },
            ];
            sendReport(res, 'student_roster', columns, rows, {}, format);
        } catch (error) {
            console.error('Error building students report:', error);
            res.status(500).json({ message: 'Server error building report.' });
        }
    });

    // Send payment reminders for a set of unpaid invoices. Creates an in-app
    // notification for each student and returns a WhatsApp deep-link (wa.me) per
    // invoice so the admin can send the reminder to the parent with one tap.
    app.post('/api/invoices/send-reminders', ensureAdmin, async (req, res) => {
        try {
            const { invoice_ids } = req.body;
            if (!Array.isArray(invoice_ids) || invoice_ids.length === 0) {
                return res.status(400).json({ message: 'invoice_ids required' });
            }
            const rows = (await pool.query(
                `SELECT i.id, i.amount, i.currency, i.billing_period, i.due_date, i.status,
                        u.id AS student_id, u.name AS student_name, u.contact_number AS phone
                 FROM invoices i LEFT JOIN users u ON i.student_id = u.id
                 WHERE i.id = ANY($1) AND LOWER(i.status) <> 'paid'`,
                [invoice_ids]
            )).rows;
            const results = rows.map((r) => {
                const amt = Number(r.amount || 0).toFixed(0);
                const msg = `Dear Parent, a gentle reminder from Nadanaloga Academy: ${r.student_name}'s fee of INR ${amt} for ${r.billing_period || 'this month'} is pending${r.due_date ? ` (due ${String(r.due_date).split('T')[0]})` : ''}. Kindly pay at your earliest. Thank you.`;
                // Normalise Indian numbers to wa.me format (91XXXXXXXXXX).
                let digits = String(r.phone || '').replace(/\D/g, '');
                if (digits.length === 10) digits = '91' + digits;
                const waLink = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(msg)}` : null;
                // In-app reminder too.
                try {
                    if (r.student_id) createNotificationForUser(r.student_id, 'Fee Reminder',
                        `Your fee of INR ${amt} for ${r.billing_period || 'this month'} is pending. Please pay soon.`, 'Warning');
                } catch (_) {}
                return { invoice_id: r.id, student_name: r.student_name, phone: r.phone || null, amount: amt, message: msg, wa_link: waLink };
            });
            res.json({ count: results.length, reminders: results });
        } catch (error) {
            console.error('Error sending reminders:', error);
            res.status(500).json({ message: 'Server error sending reminders.' });
        }
    });

    // --- Invoice API Endpoints ---
    // Login required. Admins see every bill; anyone else only their own household's.
    // This endpoint used to have NO auth at all: anyone could list every bill with
    // the student's name, email and phone number.
    app.get('/api/invoices', ensureAuthenticated, async (req, res) => {
        try {
            const { course_id, batch_id, grade_id, status, billing_period, student_id, search } = req.query;
            const params = [];
            const where = [];
            const me = req.session.user;
            const isAdminUser = String(me.role || '').toLowerCase() === 'admin' || me.is_super_admin === true;
            if (!isAdminUser) {
                const { studentIds } = await householdFor(req);
                params.push(studentIds.map(Number));
                where.push(`i.student_id = ANY($${params.length})`);
            }
            if (course_id) { params.push(course_id); where.push(`i.course_id = $${params.length}`); }
            if (batch_id) { params.push(batch_id); where.push(`i.batch_id = $${params.length}`); }
            if (grade_id) { params.push(grade_id); where.push(`i.grade_id = $${params.length}`); }
            if (status) { params.push(String(status).toLowerCase()); where.push(`LOWER(i.status) = $${params.length}`); }
            if (billing_period) { params.push(billing_period); where.push(`i.billing_period = $${params.length}`); }
            if (student_id) { params.push(student_id); where.push(`i.student_id = $${params.length}`); }
            if (search) { params.push(`%${search}%`); where.push(`(u.name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR u.user_id ILIKE $${params.length})`); }
            const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
            const result = await pool.query(`
                SELECT i.*, u.id as student_id, u.name as student_name, u.email as student_email,
                    u.contact_number as student_phone,
                    (SELECT ip.status FROM invoice_payments ip
                     WHERE ip.invoice_id = i.id ORDER BY ip.submitted_at DESC LIMIT 1) as payment_status,
                    lp.receipt_number, lp.payment_method AS paid_method, lp.paid_at, lp.collected_by_name
                FROM invoices i
                LEFT JOIN users u ON i.student_id = u.id
                LEFT JOIN LATERAL (
                    SELECT receipt_number, payment_method, paid_at, collected_by_name FROM invoice_payments
                    WHERE invoice_id = i.id AND status = 'approved' ORDER BY id DESC LIMIT 1
                ) lp ON true
                ${whereSql}
                ORDER BY i.created_at DESC
            `, params);
            const invoices = result.rows.map(row => ({
                ...row,
                student: row.student_id ? {
                    id: row.student_id,
                    name: row.student_name,
                    email: row.student_email,
                    phone: row.student_phone
                } : null
            }));
            res.json(invoices);
        } catch (error) {
            console.error('Error fetching invoices:', error);
            res.status(500).json({ message: 'Server error fetching invoices.' });
        }
    });

    app.post('/api/invoices', ensureAdmin, async (req, res) => {
        try {
            // status / payment_details are deliberately NOT accepted: a new bill is
            // always unpaid, and it can only become paid through the payment ledger
            // (recordPayments). Accepting status='paid' here let a bill be created
            // already paid with no payment record, receipt or collector.
            const { student_id, fee_structure_id, course_name, amount, currency, issue_date, due_date, billing_period } = req.body;
            if (!student_id || !(Number(amount) > 0)) {
                return res.status(400).json({ message: 'A student and an amount greater than zero are required.' });
            }

            // Calculate discount if applicable
            let original_amount = amount;
            let discount_percentage = null;
            let discount_amount = null;
            let final_amount = amount;

            if (student_id && fee_structure_id) {
                // Get fee structure to find course_id and batch_ids
                const feeStructureResult = await pool.query('SELECT course_id, batch_ids FROM fee_structures WHERE id = $1', [fee_structure_id]);
                if (feeStructureResult.rows.length > 0) {
                    const { course_id, batch_ids } = feeStructureResult.rows[0];

                    // Query for applicable discounts (batch-level takes precedence)
                    let discountQuery = `
                        SELECT discount_percentage, discount_type
                        FROM student_discounts
                        WHERE student_id = $1
                          AND course_id = $2
                          AND is_active = TRUE
                        ORDER BY
                          CASE WHEN discount_type = 'batch' THEN 1 ELSE 2 END,
                          discount_percentage DESC
                        LIMIT 1
                    `;

                    const discountResult = await pool.query(discountQuery, [student_id, course_id]);

                    if (discountResult.rows.length > 0) {
                        discount_percentage = parseFloat(discountResult.rows[0].discount_percentage);
                        discount_amount = (amount * discount_percentage) / 100;
                        final_amount = amount - discount_amount;
                    }
                }
            }

            const result = await pool.query(
                `INSERT INTO invoices (student_id, fee_structure_id, course_name, amount, currency, issue_date, due_date, billing_period, status, payment_details, original_amount, discount_percentage, discount_amount)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *`,
                [student_id, fee_structure_id || null, course_name, final_amount, currency || 'INR', issue_date || null, due_date || null, billing_period, 'pending', null, original_amount, discount_percentage, discount_amount]
            );
            res.status(201).json(result.rows[0]);

            // Send invoice email to student (fire-and-forget)
            if (student_id) {
                (async () => {
                    try {
                        const students = await getUsersByIds([student_id]);
                        if (students.length > 0) {
                            const student = students[0];
                            const discountInfo = discount_percentage ? `\n🎁 Discount: ${discount_percentage}% off (₹${discount_amount?.toFixed(0)} saved!)` : '';
                            const amountInfo = discount_percentage ? `Original: ${currency || 'INR'} ${original_amount}\n💰 Final Amount: ${currency || 'INR'} ${final_amount}` : `💰 Amount: ${currency || 'INR'} ${final_amount}`;
                            const msg = `A new fee invoice has been generated for you.\n\n📋 Invoice #${result.rows[0].id}\n📚 Course: ${course_name || 'Not specified'}\n${amountInfo}${discountInfo}\n📅 Issue Date: ${issue_date || 'Today'}\n⏰ Due Date: ${due_date || 'Not specified'}\n📊 Status: ${status || 'Pending'}\n\nPlease log in to your portal to view and pay your invoice.\n\nBest regards,\nNadanaloga Academy Team`;
                            sendEmailBackground(student.email, student.name, `Fee Invoice - ${course_name || 'Nadanaloga Academy'}`, msg);
                            const notifMsg = discount_percentage
                                ? `Invoice of ${currency || 'INR'} ${final_amount} (${discount_percentage}% discount applied!) for ${course_name || 'fees'} is due by ${due_date || 'TBA'}.`
                                : `Invoice of ${currency || 'INR'} ${final_amount} for ${course_name || 'fees'} is due by ${due_date || 'TBA'}.`;
                            createNotificationForUser(student.id, 'New Invoice', notifMsg, 'Info');
                        }
                    } catch (e) {
                        console.error('[Invoice] Error sending email:', e.message);
                    }
                })();
            }
        } catch (error) {
            console.error('Error creating invoice:', error);
            res.status(500).json({ message: 'Server error creating invoice.' });
        }
    });

    app.put('/api/invoices/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { status, payment_details } = req.body;
            const current = (await pool.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
            if (!current) return res.status(404).json({ message: 'Invoice not found' });
            const want = String(status || '').toLowerCase();
            const isPaid = String(current.status || '').toLowerCase() === 'paid';

            if (want === 'paid') {
                // Old "Mark paid" buttons (and older app builds) land here. Route them
                // through the ledger so they get a receipt, a collector and a family
                // notification — status is never flipped by hand any more.
                if (isPaid) return res.json(current); // idempotent for repeat taps
                let pd = payment_details || {};
                if (typeof pd === 'string') { try { pd = JSON.parse(pd); } catch (_) { pd = {}; } }
                const raw = String(pd.payment_method || '').trim();
                const method = !raw || /^(offline|cash)$/i.test(raw) ? 'Cash' : raw;
                const receipt = await recordPayments({
                    invoiceIds: [Number(id)], method, transactionId: pd.transaction_id || null,
                    collectedBy: { id: req.session.user.id, name: req.session.user.name },
                });
                const updated = (await pool.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
                return res.json({ ...updated, receipt_number: receipt.receiptNumber });
            }
            if (isPaid) {
                return res.status(409).json({
                    message: 'This bill is paid. To undo a payment, reverse its receipt — that keeps an audit trail and tells the family.',
                });
            }
            const result = await pool.query(
                `UPDATE invoices SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
                [want || current.status, id]
            );
            res.json(result.rows[0]);
        } catch (error) {
            sendLedgerError(res, error, 'Server error updating invoice.');
        }
    });

    // --- Invoice Payment Proof API Endpoints ---
    // One screenshot for several bills ("Pay all" in the app). Each bill gets
    // a 'submitted' row sharing the screenshot and a proof_group; the admin
    // approves or rejects them together. Bills must be unpaid, in the
    // family's household, and not already waiting for a decision.
    app.post('/api/payment-proofs', ensureAuthenticated, uploadPaymentProof.single('proof'), async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ message: 'Payment screenshot is required.' });
            const ids = [...new Set(String(req.body.invoice_ids || '').split(',').map(Number).filter(Number.isInteger))];
            if (ids.length === 0) return res.status(400).json({ message: 'No bills selected.' });
            const user = req.session.user;
            const isAdmin = String(user.role || '').toLowerCase() === 'admin' || user.is_super_admin === true;
            const { studentIds } = await householdFor(req);
            const inv = (await pool.query(
                `SELECT i.*, (SELECT status FROM invoice_payments WHERE invoice_id = i.id ORDER BY id DESC LIMIT 1) AS last_proof
                   FROM invoices i WHERE i.id = ANY($1::int[])`, [ids])).rows;
            if (inv.length !== ids.length) return res.status(404).json({ message: 'One or more bills were not found.' });
            for (const i of inv) {
                if (!isAdmin && !studentIds.map(Number).includes(Number(i.student_id))) {
                    return res.status(403).json({ message: 'You can only pay bills of your own family.' });
                }
                if (String(i.status).toLowerCase() === 'paid') return res.status(409).json({ message: `Bill #${i.id} is already paid.` });
                if (i.last_proof === 'submitted') return res.status(409).json({ message: `Bill #${i.id} already has a screenshot waiting to be checked.` });
            }
            // On-leave (waived) bills have nothing to pay: leave them out (an
            // older app could include them, and approval then failed).
            const payable = inv.filter(i => String(i.status).toLowerCase() !== 'waived');
            if (payable.length === 0) return res.status(409).json({ message: 'These bills are marked on leave: nothing to pay.' });
            const proofUrl = `/uploads/payments/${req.file.filename}`;
            const group = payable.length > 1 ? uuidv4() : null;
            const { transaction_id, payment_date } = req.body;
            const rows = [];
            // The bills are locked while the screenshot is stored, so a second
            // tap (or a second phone) arriving at the same moment cannot put a
            // second screenshot on the same bill.
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                await client.query('SELECT id FROM invoices WHERE id = ANY($1::int[]) FOR UPDATE', [payable.map(i => i.id)]);
                const waiting = (await client.query(
                    `SELECT invoice_id FROM invoice_payments WHERE invoice_id = ANY($1::int[]) AND status = 'submitted' LIMIT 1`,
                    [payable.map(i => i.id)])).rows[0];
                if (waiting) {
                    await client.query('ROLLBACK');
                    fs.unlink(req.file.path, () => {});
                    return res.status(409).json({ message: 'We already have your screenshot for this bill. The academy will confirm it soon.' });
                }
                for (const i of payable) {
                    rows.push((await client.query(
                        `INSERT INTO invoice_payments (invoice_id, student_id, amount, payment_method, transaction_id, payment_date, proof_url, status, proof_group)
                         VALUES ($1, $2, $3, 'UPI', $4, $5, $6, 'submitted', $7) RETURNING *`,
                        [i.id, i.student_id, i.amount, transaction_id || null, payment_date || null, proofUrl, group])).rows[0]);
                }
                await client.query('COMMIT');
            } catch (e) {
                await client.query('ROLLBACK').catch(() => {});
                throw e;
            } finally {
                client.release();
            }
            const total = payable.reduce((s, i) => s + Number(i.amount || 0), 0);
            res.status(201).json({ success: true, payments: rows, total });
            (async () => {
                const admins = await getActiveAdmins();
                for (const a of admins) {
                    createNotificationForUser(a.id, 'Payment Awaiting Verification',
                        `${user.name || 'A family'} sent a payment screenshot for ${inv.length} bill${inv.length === 1 ? '' : 's'} (${inr(total)}). Please verify it under Fees.`,
                        'Info', 'admin');
                }
            })().catch(e => console.error('[PaymentProofs] notify failed:', e.message));
        } catch (error) {
            console.error('Error submitting payment proofs:', error);
            res.status(500).json({ message: 'Server error submitting the screenshot.' });
        }
    });

    // Screenshots waiting for the academy, one entry per screenshot (a group
    // of bills or a single bill), with the family and every bill it covers.
    app.get('/api/payment-proofs/pending', ensureAdmin, async (req, res) => {
        try {
            // A screenshot left waiting for a bill that is already paid (or on
            // leave) is closed quietly: there is nothing left to verify.
            await pool.query(
                `UPDATE invoice_payments ip SET status = 'superseded', updated_at = NOW(),
                        notes = COALESCE(ip.notes || ' · ', '') || 'Bill already settled'
                   FROM invoices i
                  WHERE i.id = ip.invoice_id AND ip.status = 'submitted'
                    AND LOWER(COALESCE(i.status, '')) IN ('paid', 'waived')`);
            const rows = (await pool.query(
                `SELECT ip.id, ip.invoice_id, ip.amount, ip.transaction_id, ip.payment_date, ip.proof_url,
                        ip.submitted_at, ip.proof_group, i.course_name, i.billing_period, i.status AS invoice_status,
                        u.id AS student_id, u.name AS student_name, u.user_id, u.contact_number, u.parent_id,
                        p.name AS parent_name
                   FROM invoice_payments ip
                   JOIN invoices i ON i.id = ip.invoice_id
                   LEFT JOIN users u ON u.id = ip.student_id
                   LEFT JOIN users p ON p.id = u.parent_id
                  WHERE ip.status = 'submitted'
                  ORDER BY ip.submitted_at DESC, ip.id`)).rows;
            const groups = new Map();
            for (const r of rows) {
                const key = r.proof_group || `p${r.id}`;
                if (!groups.has(key)) {
                    groups.set(key, {
                        key, payment_id: r.id, proof_url: r.proof_url, transaction_id: r.transaction_id,
                        payment_date: r.payment_date, submitted_at: r.submitted_at,
                        family: r.parent_name || r.student_name, phone: r.contact_number, total: 0, bills: [],
                    });
                }
                const g = groups.get(key);
                g.total += Number(r.amount || 0);
                g.bills.push({ invoice_id: r.invoice_id, student_id: r.student_id, student_name: r.student_name,
                    user_id: r.user_id, course_name: r.course_name, billing_period: r.billing_period, amount: Number(r.amount || 0) });
            }
            res.json([...groups.values()]);
        } catch (error) {
            console.error('Error listing pending payment proofs:', error);
            res.status(500).json({ message: 'Server error listing payment screenshots.' });
        }
    });

    app.post('/api/invoices/:id/payment-proof', ensureAuthenticated, uploadPaymentProof.single('proof'), async (req, res) => {
        try {
            const { id } = req.params;
            if (!req.file) {
                return res.status(400).json({ message: 'Payment proof image is required.' });
            }

            const invoiceResult = await pool.query('SELECT * FROM invoices WHERE id = $1', [id]);
            if (invoiceResult.rows.length === 0) {
                return res.status(404).json({ message: 'Invoice not found' });
            }
            const invoice = invoiceResult.rows[0];

            const user = req.session.user;
            const isAdminUser = (user?.role && user.role.toLowerCase() === 'admin') || user?.is_super_admin === true;
            // Anyone in the household may submit proof for any of its students.
            const { studentIds: householdStudentIds } = await householdFor(req);
            if (!isAdminUser && !householdStudentIds.map(Number).includes(Number(invoice.student_id))) {
                return res.status(403).json({ message: 'Forbidden: You can only submit proof for a student in your household.' });
            }

            const { transaction_id, payment_date, amount, payment_method } = req.body;
            const proofUrl = `/uploads/payments/${req.file.filename}`;
            const paymentAmount = amount || invoice.amount;
            const method = payment_method || 'UPI';

            // Record the proof as 'submitted' (pending verification). The invoice is
            // NOT auto-marked paid — an admin reviews the proof against the bank and
            // approves it (PUT /api/invoice-payments/:id), which then marks it paid.
            // One screenshot per bill at a time. Without this a family that sent
            // it twice (two taps, or from two screens) showed up twice under
            // "Payments to verify". The bill is locked while we look and store.
            let result;
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                const now = (await client.query('SELECT status FROM invoices WHERE id = $1 FOR UPDATE', [id])).rows[0];
                const state = String(now?.status || '').toLowerCase();
                const waiting = (await client.query(
                    `SELECT 1 FROM invoice_payments WHERE invoice_id = $1 AND status = 'submitted' LIMIT 1`, [id])).rows.length > 0;
                const refuse = state === 'paid' ? 'This bill is already paid.'
                    : state === 'waived' ? 'This bill is marked on leave: nothing to pay.'
                    : waiting ? 'We already have your screenshot for this bill. The academy will confirm it soon.'
                    : null;
                if (refuse) {
                    await client.query('ROLLBACK');
                    fs.unlink(req.file.path, () => {});
                    return res.status(409).json({ message: refuse });
                }
                result = await client.query(
                    `INSERT INTO invoice_payments (invoice_id, student_id, amount, payment_method, transaction_id, payment_date, proof_url, status)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted') RETURNING *`,
                    [id, invoice.student_id, paymentAmount, method, transaction_id || null, payment_date || null, proofUrl]
                );
                await client.query('COMMIT');
            } catch (e) {
                await client.query('ROLLBACK').catch(() => {});
                throw e;
            } finally {
                client.release();
            }

            console.log(`[InvoicePayment] Proof submitted for invoice #${id}, awaiting admin verification`);

            res.status(201).json(result.rows[0]);

            // Notify admins so they can verify (fire-and-forget)
            (async () => {
                try {
                    const admins = await getActiveAdmins();
                    const displayName = user?.name || 'Student';
                    for (const admin of admins) {
                        createNotificationForUser(
                            admin.id,
                            'Payment Awaiting Verification',
                            `${displayName} submitted payment proof for Invoice #${id}. Please verify and approve.`,
                            'Info', 'admin'
                        );
                    }
                    console.log(`[InvoicePayment] Notified ${admins.length} admins for invoice #${id}`);
                } catch (e) {
                    console.error('[InvoicePayment] Error notifying admins:', e.message);
                }
            })();
        } catch (error) {
            console.error('Error submitting payment proof:', error);
            res.status(500).json({ message: 'Server error submitting payment proof.' });
        }
    });

    app.get('/api/invoices/:id/payment-proof', ensureAuthenticated, async (req, res) => {
        try {
            const { id } = req.params;
            const invoiceResult = await pool.query('SELECT * FROM invoices WHERE id = $1', [id]);
            if (invoiceResult.rows.length === 0) {
                return res.status(404).json({ message: 'Invoice not found' });
            }
            const invoice = invoiceResult.rows[0];

            const user = req.session.user;
            const isAdminUser = (user?.role && user.role.toLowerCase() === 'admin') || user?.is_super_admin === true;
            if (!isAdminUser && invoice.student_id !== user?.id) {
                return res.status(403).json({ message: 'Forbidden: You can only view your own payment proof.' });
            }

            const result = await pool.query(
                `SELECT * FROM invoice_payments WHERE invoice_id = $1 ORDER BY submitted_at DESC LIMIT 1`,
                [id]
            );
            res.json(result.rows[0] || null);
        } catch (error) {
            console.error('Error fetching payment proof:', error);
            res.status(500).json({ message: 'Server error fetching payment proof.' });
        }
    });

    app.get('/api/invoice-payments', ensureAdmin, async (req, res) => {
        try {
            const { status } = req.query;
            const params = [];
            let whereClause = '';
            if (status) {
                params.push(status);
                whereClause = `WHERE ip.status = $${params.length}`;
            }
            const result = await pool.query(
                `
                SELECT ip.*, u.name as student_name, u.email as student_email,
                       i.course_name, i.amount as invoice_amount, i.currency, i.status as invoice_status
                FROM invoice_payments ip
                LEFT JOIN users u ON ip.student_id = u.id
                LEFT JOIN invoices i ON ip.invoice_id = i.id
                ${whereClause}
                ORDER BY ip.submitted_at DESC
                `,
                params
            );
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching invoice payments:', error);
            res.status(500).json({ message: 'Server error fetching invoice payments.' });
        }
    });

    app.put('/api/invoice-payments/:id', ensureAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { status, notes } = req.body;
            if (!status || !['approved', 'rejected', 'submitted'].includes(status)) {
                return res.status(400).json({ message: 'Invalid status. Must be approved, rejected, or submitted.' });
            }
            const payment = (await pool.query('SELECT * FROM invoice_payments WHERE id = $1', [id])).rows[0];
            if (!payment) return res.status(404).json({ message: 'Invoice payment not found' });

            // A screenshot that paid several bills is decided as one.
            const group = payment.proof_group
                ? (await pool.query(`SELECT * FROM invoice_payments WHERE proof_group = $1 AND status = 'submitted' ORDER BY id`,
                    [payment.proof_group])).rows
                : [payment];
            if (status === 'approved') {
                // Approving a proof goes through the ledger like every other payment:
                // receipt number, approving admin, bill marked paid, family notified,
                // and it refuses if the bill was already paid some other way.
                let rows = group.length ? group : [payment];
                // Bills in the screenshot that were since marked on leave
                // (waived) have nothing to collect: close those rows and
                // approve the rest, instead of refusing the whole screenshot.
                const waivedIds = new Set((await pool.query(
                    `SELECT id FROM invoices WHERE id = ANY($1::int[]) AND LOWER(COALESCE(status, '')) = 'waived'`,
                    [rows.map(r => r.invoice_id)])).rows.map(r => r.id));
                if (waivedIds.size) {
                    const closing = rows.filter(r => waivedIds.has(r.invoice_id)).map(r => r.id);
                    rows = rows.filter(r => !waivedIds.has(r.invoice_id));
                    if (!rows.length) return res.status(409).json({ message: 'Every bill in this screenshot is marked on leave: nothing to collect. Reject it, or remove the on-leave adjustment first.' });
                    await pool.query(
                        `UPDATE invoice_payments SET status = 'superseded', updated_at = NOW(),
                                notes = COALESCE(notes || ' · ', '') || 'Bill on leave (no fee)'
                          WHERE id = ANY($1::int[]) AND status = 'submitted'`, [closing]);
                }
                const receipt = await recordPayments({
                    invoiceIds: rows.map(r => r.invoice_id), method: payment.payment_method || 'UPI',
                    transactionId: payment.transaction_id || null,
                    collectedBy: { id: req.session.user.id, name: req.session.user.name },
                    notes: notes || null,
                    existingByInvoice: Object.fromEntries(rows.map(r => [r.invoice_id, r.id])),
                });
                const updated = (await pool.query('SELECT * FROM invoice_payments WHERE id = $1', [id])).rows[0];
                return res.json({ ...updated, receipt_number: receipt.receiptNumber });
            }
            if (payment.status === 'approved') {
                return res.status(409).json({
                    message: 'This payment is already approved. To undo it, reverse its receipt instead.',
                });
            }
            const groupIds = (group.length ? group : [payment]).map(r => r.id);
            if (!groupIds.includes(payment.id)) groupIds.push(payment.id);
            const result = await pool.query(
                `UPDATE invoice_payments SET status = $1, notes = $2, updated_at = NOW() WHERE id = ANY($3::int[]) RETURNING *`,
                [status, notes || null, groupIds]
            );
            res.json(result.rows.find(r => r.id === payment.id) || result.rows[0]);

            if (status === 'rejected' && payment.student_id) {
                (async () => {
                    try {
                        const c = await resolveFeeContact(payment.student_id);
                        if (c) {
                            createNotificationForUser(c.userId, 'Payment proof not accepted',
                                `Your payment screenshot could not be verified${notes ? `: ${notes}` : ''}. Please pay or upload again.`, 'Warning');
                        }
                    } catch (e) {
                        console.error('[InvoicePayment] Error notifying rejection:', e.message);
                    }
                })();
            }
        } catch (error) {
            sendLedgerError(res, error, 'Server error updating payment.');
        }
    });

    // --- Banners -----------------------------------------------------------
    // The academy's own announcements with a picture: a new course, a
    // workshop, something to buy. Admin -> Banners creates them; families and
    // teachers see them at the top of the app home, optionally only those of
    // chosen courses, and optionally as one push notification with the picture.
    const BANNERS_DIR = path.join(UPLOADS_DIR, 'banners');
    if (!fs.existsSync(BANNERS_DIR)) fs.mkdirSync(BANNERS_DIR, { recursive: true });
    const uploadBanner = multer({
        storage: multer.diskStorage({
            destination: (req, file, cb) => cb(null, BANNERS_DIR),
            filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname).toLowerCase()}`),
        }),
        // Photos only: an SVG can carry script, and a phone cannot show one in a notification.
        fileFilter: (req, file, cb) => (['.png', '.jpg', '.jpeg', '.webp'].includes(path.extname(file.originalname).toLowerCase())
            ? cb(null, true) : cb(new Error('The banner must be a PNG, JPG or WebP picture.'), false)),
        limits: { fileSize: 3 * 1024 * 1024 },
    });
    const bannerUpload = (req, res, next) => uploadBanner.single('image')(req, res, (err) => {
        if (!err) return next();
        res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'The picture is larger than 3 MB. Please use a smaller one.' : err.message });
    });
    const PUBLIC_SITE_URL = String(process.env.PUBLIC_SITE_URL || 'https://nadanaloga.com').replace(/\/+$/, '');
    const bannersReady = pool.query(`
        CREATE TABLE IF NOT EXISTS banners (
            id SERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            body TEXT,
            image_url TEXT NOT NULL,
            link_url TEXT,
            link_label TEXT,
            course_ids INTEGER[] NOT NULL DEFAULT '{}',
            show_families BOOLEAN NOT NULL DEFAULT true,
            show_teachers BOOLEAN NOT NULL DEFAULT true,
            starts_on DATE NOT NULL DEFAULT CURRENT_DATE,
            ends_on DATE,
            is_active BOOLEAN NOT NULL DEFAULT true,
            sort_order INTEGER NOT NULL DEFAULT 0,
            notify BOOLEAN NOT NULL DEFAULT false,
            notified_at TIMESTAMPTZ,
            notified_count INTEGER,
            created_by INTEGER,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`).catch(e => console.error('[Banners] could not create table:', e.message));

    const bannerView = (b, today) => {
        const day = (v) => (v ? toDateStr(parseLocalDate(v)) : null);
        const starts = day(b.starts_on), ends = day(b.ends_on);
        return {
            id: b.id, title: b.title, body: b.body || '', image_url: b.image_url,
            link_url: b.link_url || '', link_label: b.link_label || '',
            course_ids: (b.course_ids || []).map(Number),
            show_families: b.show_families, show_teachers: b.show_teachers,
            starts_on: starts, ends_on: ends, is_active: b.is_active, sort_order: b.sort_order,
            notify: b.notify, notified_at: b.notified_at, notified_count: b.notified_count,
            // What the admin list says about it today.
            state: !b.is_active ? 'off' : starts > today ? 'scheduled' : (ends && ends < today) ? 'ended' : 'live',
        };
    };
    const LIVE_BANNER_SQL = `is_active = true AND starts_on <= $1::date AND (ends_on IS NULL OR ends_on >= $1::date)`;

    // Read and check the admin's form. Returns { error } or the column values.
    const readBannerForm = (body, { partial = false } = {}) => {
        const out = {};
        const has = (k) => body[k] !== undefined;
        const text = (v, max) => String(v ?? '').trim().slice(0, max);
        const bool = (v) => v === true || v === 'true' || v === '1' || v === 1;
        const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
        if (!partial || has('title')) {
            out.title = text(body.title, 80);
            if (!out.title) return { error: 'Give the banner a title.' };
        }
        if (!partial || has('body')) out.body = text(body.body, 200) || null;
        if (!partial || has('link_url')) {
            const link = text(body.link_url, 500);
            if (link && !/^https?:\/\/\S+$/i.test(link)) return { error: 'The link must start with https:// or http://' };
            out.link_url = link || null;
        }
        if (!partial || has('link_label')) out.link_label = text(body.link_label, 30) || null;
        if (!partial || has('course_ids')) {
            let ids = body.course_ids;
            if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch { ids = ids.split(','); } }
            out.course_ids = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
        }
        if (!partial || has('show_families')) out.show_families = has('show_families') ? bool(body.show_families) : true;
        if (!partial || has('show_teachers')) out.show_teachers = has('show_teachers') ? bool(body.show_teachers) : true;
        if (!partial || has('starts_on')) out.starts_on = date(body.starts_on) || todayIso();
        if (!partial || has('ends_on')) out.ends_on = date(body.ends_on);
        if (!partial || has('is_active')) out.is_active = has('is_active') ? bool(body.is_active) : true;
        if (!partial || has('sort_order')) out.sort_order = Number.parseInt(body.sort_order, 10) || 0;
        if (!partial || has('notify')) out.notify = has('notify') ? bool(body.notify) : false;
        return out;
    };

    /**
     * Send the one notification of each banner that asked for it and is live:
     * a push with the picture, and a line in the app's notification list.
     * One per household, however many children it has. Runs after a save and
     * hourly, so a banner dated for later is announced on its first day.
     */
    const sendBannerNotifications = async () => {
        await bannersReady;
        const today = todayIso();
        const due = (await pool.query(
            `SELECT id FROM banners WHERE notify = true AND notified_at IS NULL AND ${LIVE_BANNER_SQL}`, [today])).rows;
        for (const d of due) {
            // Claim it first, so two runs cannot both send.
            const b = (await pool.query(
                'UPDATE banners SET notified_at = NOW() WHERE id = $1 AND notified_at IS NULL RETURNING *', [d.id])).rows[0];
            if (!b) continue;
            try {
                const ch = await channelsFor('content.banner');
                const courses = (b.course_ids || []).map(Number);
                const people = new Set();
                if (b.show_families) {
                    const students = (await pool.query(
                        `SELECT u.id FROM users u
                          WHERE LOWER(TRIM(u.role)) = 'student' AND u.is_deleted = false AND (u.status IS NULL OR LOWER(u.status) = 'active')
                            AND (cardinality($1::int[]) = 0
                                 OR EXISTS (SELECT 1 FROM student_course_grades g WHERE g.student_id = u.id AND g.course_id = ANY($1::int[]))
                                 OR EXISTS (SELECT 1 FROM batches bt WHERE bt.course_id = ANY($1::int[]) AND u.id = ANY(COALESCE(bt.student_ids, ARRAY[]::int[]))))`,
                        [courses])).rows;
                    for (const s of students) {
                        const contact = await resolveFeeContact(s.id).catch(() => null);
                        people.add(Number(contact?.userId || s.id));
                    }
                }
                if (b.show_teachers) {
                    const teachers = (await pool.query(
                        `SELECT u.id FROM users u
                          WHERE LOWER(TRIM(u.role)) = 'teacher' AND u.is_deleted = false AND (u.status IS NULL OR LOWER(u.status) = 'active')
                            AND (cardinality($1::int[]) = 0
                                 OR EXISTS (SELECT 1 FROM batches bt WHERE bt.teacher_id = u.id AND bt.course_id = ANY($1::int[])))`,
                        [courses])).rows;
                    for (const t of teachers) people.add(Number(t.id));
                }
                const ids = [...people];
                const text = b.body || (b.link_label ? `${b.link_label} — tap to open` : 'Tap to see more.');
                if (ch.in_app) {
                    for (const id of ids) {
                        await pool.query('INSERT INTO notifications (user_id, title, message, type) VALUES ($1, $2, $3, $4)',
                            [id, b.title, text, 'Info']).catch(() => {});
                    }
                }
                let sent = 0;
                if (ch.push && firebaseMessaging && ids.length) {
                    const tokens = (await pool.query(
                        `SELECT DISTINCT fcm_token FROM user_fcm_tokens
                          WHERE is_active = true
                            AND (user_id = ANY($1::int[])
                                 OR user_id IN (SELECT parent_id FROM users WHERE id = ANY($1::int[]) AND parent_id IS NOT NULL))`,
                        [ids])).rows.map(r => r.fcm_token);
                    const image = /^https?:\/\//i.test(b.image_url) ? b.image_url : `${PUBLIC_SITE_URL}${b.image_url}`;
                    for (let i = 0; i < tokens.length; i += 500) {
                        const chunk = tokens.slice(i, i + 500);
                        const response = await firebaseMessaging.sendEachForMulticast({
                            tokens: chunk,
                            notification: { title: b.title, body: text, imageUrl: image },
                            data: { type: 'banner', banner_id: String(b.id) },
                            android: { priority: 'high', notification: { sound: 'default', channelId: 'nadanaloga_notifications', imageUrl: image } },
                            apns: { payload: { aps: { sound: 'default', 'mutable-content': 1 } }, fcmOptions: { imageUrl: image } },
                        });
                        sent += response.successCount;
                        response.responses.forEach((resp, idx) => {
                            const code = resp.error && resp.error.code;
                            if (code === 'messaging/invalid-registration-token' || code === 'messaging/registration-token-not-registered') {
                                pool.query('UPDATE user_fcm_tokens SET is_active = false WHERE fcm_token = $1', [chunk[idx]]).catch(() => {});
                            }
                        });
                    }
                }
                await pool.query('UPDATE banners SET notified_count = $1 WHERE id = $2', [ids.length, b.id]);
                console.log(`[Banners] "${b.title}": told ${ids.length} people, push reached ${sent} phones`);
            } catch (e) {
                console.error(`[Banners] notification for #${b.id} failed:`, e.message);
            }
        }
    };

    // The banners this login should see, in the admin's order.
    app.get('/api/banners', ensureAuthenticated, async (req, res) => {
        try {
            await bannersReady;
            const today = todayIso();
            const rows = (await pool.query(
                `SELECT * FROM banners WHERE ${LIVE_BANNER_SQL} ORDER BY sort_order, id DESC LIMIT 20`, [today])).rows;
            if (isAdminUser(req) || req.session.user.is_super_admin === true) return res.json(rows.map(b => bannerView(b, today)));
            const me = req.session.user;
            const { studentIds, profiles } = await householdFor(req);
            const teacherIds = await teacherIdsFor(req);
            const isTeacher = String(me.role || '').toLowerCase() === 'teacher' || profiles.some(p => p.role === 'Teacher');
            const isFamily = studentIds.length > 0 || String(me.role || '').toLowerCase() === 'student';
            const sIds = studentIds.length ? studentIds.map(Number) : [Number(me.id)];
            const familyCourses = isFamily ? (await pool.query(
                `SELECT course_id FROM student_course_grades WHERE student_id = ANY($1::int[])
                 UNION SELECT course_id FROM batches WHERE student_ids && $1::int[]`, [sIds])).rows.map(r => Number(r.course_id)) : [];
            const teacherCourses = isTeacher ? (await pool.query(
                'SELECT DISTINCT course_id FROM batches WHERE teacher_id = ANY($1::int[])', [teacherIds])).rows.map(r => Number(r.course_id)) : [];
            const forCourses = (b, mine) => !b.course_ids || b.course_ids.length === 0 || b.course_ids.some(c => mine.includes(Number(c)));
            res.json(rows
                .filter(b => (b.show_families && isFamily && forCourses(b, familyCourses))
                    || (b.show_teachers && isTeacher && forCourses(b, teacherCourses)))
                .map(b => bannerView(b, today)));
        } catch (error) {
            console.error('Error listing banners:', error);
            res.json([]); // never break the home screen over a banner
        }
    });

    app.get('/api/admin/banners', ensureAdmin, async (req, res) => {
        try {
            await bannersReady;
            const today = todayIso();
            const rows = (await pool.query('SELECT * FROM banners ORDER BY sort_order, id DESC')).rows;
            res.json(rows.map(b => bannerView(b, today)));
        } catch (error) {
            console.error('Error listing banners:', error);
            res.status(500).json({ message: 'Server error listing banners.' });
        }
    });

    app.post('/api/admin/banners', ensureAdmin, bannerUpload, async (req, res) => {
        try {
            await bannersReady;
            const f = readBannerForm(req.body || {});
            const drop = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
            if (f.error) { drop(); return res.status(400).json({ message: f.error }); }
            if (!req.file) return res.status(400).json({ message: 'Choose the banner picture.' });
            if (f.ends_on && f.ends_on < f.starts_on) { drop(); return res.status(400).json({ message: 'The last day cannot be before the first day.' }); }
            if (!f.show_families && !f.show_teachers) { drop(); return res.status(400).json({ message: 'Choose who sees it: families, teachers or both.' }); }
            const row = (await pool.query(
                `INSERT INTO banners (title, body, image_url, link_url, link_label, course_ids, show_families, show_teachers,
                                      starts_on, ends_on, is_active, sort_order, notify, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
                [f.title, f.body, `/uploads/banners/${req.file.filename}`, f.link_url, f.link_label, f.course_ids, f.show_families,
                    f.show_teachers, f.starts_on, f.ends_on, f.is_active, f.sort_order, f.notify, req.session.user.id])).rows[0];
            res.status(201).json(bannerView(row, todayIso()));
            sendBannerNotifications().catch(e => console.error('[Banners] notify failed:', e.message));
        } catch (error) {
            console.error('Error creating banner:', error);
            res.status(500).json({ message: 'Server error saving the banner.' });
        }
    });

    app.put('/api/admin/banners/:id', ensureAdmin, bannerUpload, async (req, res) => {
        try {
            await bannersReady;
            const before = (await pool.query('SELECT * FROM banners WHERE id = $1', [req.params.id])).rows[0];
            const drop = () => { if (req.file) fs.unlink(req.file.path, () => {}); };
            if (!before) { drop(); return res.status(404).json({ message: 'Banner not found.' }); }
            const f = readBannerForm(req.body || {}, { partial: true });
            if (f.error) { drop(); return res.status(400).json({ message: f.error }); }
            const day = (v) => (v ? toDateStr(parseLocalDate(v)) : null);
            const starts = f.starts_on !== undefined ? f.starts_on : day(before.starts_on);
            const ends = f.ends_on !== undefined ? f.ends_on : day(before.ends_on);
            if (ends && ends < starts) { drop(); return res.status(400).json({ message: 'The last day cannot be before the first day.' }); }
            const fam = f.show_families !== undefined ? f.show_families : before.show_families;
            const tea = f.show_teachers !== undefined ? f.show_teachers : before.show_teachers;
            if (!fam && !tea) { drop(); return res.status(400).json({ message: 'Choose who sees it: families, teachers or both.' }); }
            if (req.file) f.image_url = `/uploads/banners/${req.file.filename}`;
            const cols = Object.keys(f);
            if (!cols.length) return res.json(bannerView(before, todayIso()));
            const row = (await pool.query(
                `UPDATE banners SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = NOW()
                  WHERE id = $${cols.length + 1} RETURNING *`,
                [...cols.map(c => f[c]), before.id])).rows[0];
            if (req.file && before.image_url && before.image_url.startsWith('/uploads/banners/')) {
                fs.unlink(path.join(BANNERS_DIR, path.basename(before.image_url)), () => {});
            }
            res.json(bannerView(row, todayIso()));
            sendBannerNotifications().catch(e => console.error('[Banners] notify failed:', e.message));
        } catch (error) {
            console.error('Error updating banner:', error);
            res.status(500).json({ message: 'Server error saving the banner.' });
        }
    });

    app.delete('/api/admin/banners/:id', ensureAdmin, async (req, res) => {
        try {
            await bannersReady;
            const row = (await pool.query('DELETE FROM banners WHERE id = $1 RETURNING image_url', [req.params.id])).rows[0];
            if (!row) return res.status(404).json({ message: 'Banner not found.' });
            if (row.image_url && row.image_url.startsWith('/uploads/banners/')) {
                fs.unlink(path.join(BANNERS_DIR, path.basename(row.image_url)), () => {});
            }
            res.json({ message: 'Banner deleted.' });
        } catch (error) {
            console.error('Error deleting banner:', error);
            res.status(500).json({ message: 'Server error deleting the banner.' });
        }
    });

    // --- FCM Token Management API Endpoints ---
    app.post('/api/fcm-tokens', async (req, res) => {
        try {
            const { user_id, fcm_token, device_type } = req.body;
            if (!user_id || !fcm_token) {
                return res.status(400).json({ message: 'user_id and fcm_token are required.' });
            }
            const build = Number.parseInt(req.body.app_build, 10);
            const appBuild = Number.isFinite(build) && build > 0 ? build : null;
            const result = await pool.query(
                `INSERT INTO user_fcm_tokens (user_id, fcm_token, device_type, is_active, app_build)
                 VALUES ($1, $2, $3, true, $4)
                 ON CONFLICT (user_id, fcm_token) DO UPDATE
                   SET is_active = true, created_at = NOW(),
                       app_build = COALESCE(EXCLUDED.app_build, user_fcm_tokens.app_build)
                 RETURNING *`,
                [user_id, fcm_token, device_type || 'unknown', appBuild]
            );
            res.status(201).json(result.rows[0]);
            if (appBuild && device_type === 'android') {
                adoptNewerBuild(appBuild, req.body.app_version)
                    .catch(e => console.error('[AppUpdate] could not adopt build:', e.message));
            }
        } catch (error) {
            console.error('Error registering FCM token:', error);
            res.status(500).json({ message: 'Server error registering FCM token.' });
        }
    });

    app.delete('/api/fcm-tokens', async (req, res) => {
        try {
            const { user_id, fcm_token } = req.body;
            if (!user_id || !fcm_token) {
                return res.status(400).json({ message: 'user_id and fcm_token are required.' });
            }
            await pool.query(
                `UPDATE user_fcm_tokens SET is_active = false WHERE user_id = $1 AND fcm_token = $2`,
                [user_id, fcm_token]
            );
            res.json({ message: 'FCM token deactivated.' });
        } catch (error) {
            console.error('Error removing FCM token:', error);
            res.status(500).json({ message: 'Server error removing FCM token.' });
        }
    });

    // --- Salary Management API (Super Admin only) ---

    // --- Staff admins (super admin only) --------------------------------------
    // Staff admins (role Admin) view, add and edit everything; deleting is the
    // super admin's. The super admin creates them, turns them off and resets
    // their password here.
    const staffView = (u) => ({ id: u.id, name: u.name, email: u.email, phone: u.contact_number, user_id: u.user_id,
        status: String(u.status || 'active').toLowerCase(), is_super_admin: u.is_super_admin === true,
        must_change_password: u.must_change_password === true, created_at: u.created_at });
    app.get('/api/staff-admins', ensureSuperAdmin, async (req, res) => {
        try {
            const rows = (await pool.query(
                `SELECT id, name, email, contact_number, user_id, status, is_super_admin, must_change_password, created_at
                   FROM users WHERE is_deleted = false AND (LOWER(TRIM(role)) = 'admin' OR is_super_admin = true)
                  ORDER BY is_super_admin DESC, name`)).rows;
            res.json(rows.map(staffView));
        } catch (error) {
            console.error('Error listing admins:', error);
            res.status(500).json({ message: 'Server error listing admins.' });
        }
    });
    app.post('/api/staff-admins', ensureSuperAdmin, async (req, res) => {
        try {
            const name = String(req.body.name || '').trim();
            const email = String(req.body.email || '').trim().toLowerCase();
            const phone = String(req.body.phone || '').replace(/\D/g, '').slice(-10) || null;
            const password = String(req.body.password || '');
            if (!name) return res.status(400).json({ message: 'Enter the name.' });
            if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email; staff sign in with it.' });
            if (password.length < 6) return res.status(400).json({ message: 'The first password must be at least 6 characters.' });
            if ((await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [email])).rows.length) {
                return res.status(409).json({ message: 'Someone already uses this email.' });
            }
            const uid = await nextFreeUserId();
            const hash = await bcrypt.hash(password, 10);
            const row = (await pool.query(
                `INSERT INTO users (name, display_name, email, password, role, status, contact_number, user_id, is_super_admin, must_change_password)
                 VALUES ($1::text, $1::text, $2, $3, 'Admin', 'active', $4, $5, false, true) RETURNING *`,
                [name, email, hash, phone, uid])).rows[0];
            res.status(201).json(staffView(row));
        } catch (error) {
            console.error('Error creating admin:', error);
            res.status(500).json({ message: 'Server error creating the admin.' });
        }
    });
    app.put('/api/staff-admins/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const id = Number(req.params.id);
            const target = (await pool.query(`SELECT * FROM users WHERE id = $1 AND is_deleted = false AND (LOWER(TRIM(role)) = 'admin' OR is_super_admin = true)`, [id])).rows[0];
            if (!target) return res.status(404).json({ message: 'Admin not found.' });
            const self = id === Number(req.session.user.id);
            const sets = [], vals = [];
            const put = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
            if (req.body.name !== undefined) { const n = String(req.body.name).trim(); if (!n) return res.status(400).json({ message: 'Enter the name.' }); put('name', n); put('display_name', n); }
            if (req.body.phone !== undefined) put('contact_number', String(req.body.phone || '').replace(/\D/g, '').slice(-10) || null);
            if (req.body.email !== undefined) {
                const e = String(req.body.email || '').trim().toLowerCase();
                if (!/^\S+@\S+\.\S+$/.test(e)) return res.status(400).json({ message: 'Enter a valid email.' });
                if ((await pool.query('SELECT 1 FROM users WHERE LOWER(email) = $1 AND id <> $2', [e, id])).rows.length) return res.status(409).json({ message: 'Someone already uses this email.' });
                put('email', e);
            }
            if (req.body.status !== undefined) {
                if (self) return res.status(400).json({ message: 'You cannot turn off your own access.' });
                put('status', String(req.body.status).toLowerCase() === 'active' ? 'active' : 'inactive');
            }
            if (req.body.password) {
                if (String(req.body.password).length < 6) return res.status(400).json({ message: 'The password must be at least 6 characters.' });
                put('password', await bcrypt.hash(String(req.body.password), 10));
                put('must_change_password', !self);
            }
            if (!sets.length) return res.json(staffView(target));
            vals.push(id);
            const row = (await pool.query(`UPDATE users SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length} RETURNING *`, vals)).rows[0];
            res.json(staffView(row));
        } catch (error) {
            console.error('Error updating admin:', error);
            res.status(500).json({ message: 'Server error updating the admin.' });
        }
    });
    app.delete('/api/staff-admins/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const id = Number(req.params.id);
            if (id === Number(req.session.user.id)) return res.status(400).json({ message: 'You cannot remove yourself.' });
            const r = await pool.query(`UPDATE users SET is_deleted = true, status = 'inactive', updated_at = NOW()
                                         WHERE id = $1 AND LOWER(TRIM(role)) = 'admin' AND is_super_admin IS NOT TRUE`, [id]);
            if (!r.rowCount) return res.status(404).json({ message: 'Staff admin not found.' });
            res.json({ ok: true });
        } catch (error) {
            console.error('Error removing admin:', error);
            res.status(500).json({ message: 'Server error removing the admin.' });
        }
    });

    // --- Expenses (all admins; delete = super admin) ----------------------------
    const EXPENSE_CATEGORIES = [
        'Teacher fees / salary', 'Rent', 'Electricity', 'Water & maintenance', 'Internet & phone', 'Travel & conveyance',
        'Materials & supplies', 'Costumes & props', 'Tea & snacks', 'Procurement / equipment', 'Repairs', 'Events & programmes',
        'Printing & marketing', 'Software & subscriptions', 'Bank & payment charges', 'Housekeeping', 'Miscellaneous',
    ];
    // Paid every month: the meta call lists the ones not yet entered for this month.
    const RECURRING = ['Teacher fees / salary', 'Rent', 'Electricity', 'Water & maintenance', 'Internet & phone', 'Housekeeping', 'Software & subscriptions'];
    const PAYMENT_MODES = ['Cash', 'UPI', 'Bank transfer', 'Card', 'Cheque'];
    const monthOf = (iso) => String(iso).slice(0, 7);
    const expenseView = (r) => ({ ...r, amount: Number(r.amount), expense_date: r.expense_date instanceof Date
        ? new Date(r.expense_date.getTime() - r.expense_date.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(r.expense_date).slice(0, 10) });
    const EXPENSE_SELECT = `SELECT e.*, l.name AS location_name, t.name AS teacher_name FROM expenses e
                              LEFT JOIN locations l ON l.id = e.location_id LEFT JOIN users t ON t.id = e.teacher_id`;

    app.get('/api/expenses/meta', ensureAdmin, async (req, res) => {
        try {
            const used = (await pool.query(`SELECT category, COUNT(*)::int AS n FROM expenses WHERE is_deleted = false GROUP BY category ORDER BY n DESC`)).rows;
            const categories = [...new Set([...EXPENSE_CATEGORIES, ...used.map(u => u.category)])];
            const locations = (await pool.query(`SELECT id, name FROM locations WHERE COALESCE(is_active, true) = true ORDER BY name`).catch(() => ({ rows: [] }))).rows;
            const teachers = (await pool.query(`SELECT id, name FROM users WHERE LOWER(TRIM(role)) = 'teacher' AND is_deleted = false ORDER BY name`)).rows;
            const paidTo = (await pool.query(`SELECT paid_to, COUNT(*)::int AS n FROM expenses WHERE is_deleted = false AND COALESCE(paid_to, '') <> '' GROUP BY paid_to ORDER BY n DESC LIMIT 60`)).rows.map(r => r.paid_to);
            // Recurring costs paid in the last 3 months but not yet this month
            // (by "for month" or, when blank, the date).
            const thisMonth = monthOf(todayIso());
            const recent = (await pool.query(
                `SELECT DISTINCT ON (e.category, COALESCE(e.location_id, 0), COALESCE(e.teacher_id, 0), LOWER(COALESCE(e.paid_to, '')))
                        e.category, e.location_id, e.teacher_id, e.paid_to, e.amount, e.particulars, e.payment_mode, e.expense_date,
                        COALESCE(e.for_month, to_char(e.expense_date, 'YYYY-MM')) AS month, l.name AS location_name, t.name AS teacher_name
                   FROM expenses e LEFT JOIN locations l ON l.id = e.location_id LEFT JOIN users t ON t.id = e.teacher_id
                  WHERE e.is_deleted = false AND e.category = ANY($1) AND e.expense_date >= (CURRENT_DATE - INTERVAL '100 days')
                  ORDER BY e.category, COALESCE(e.location_id, 0), COALESCE(e.teacher_id, 0), LOWER(COALESCE(e.paid_to, '')), e.expense_date DESC`,
                [RECURRING])).rows;
            const due = recent.filter(r => r.month < thisMonth).map(r => ({ ...expenseView(r), last_month: r.month }));
            // The last 13 months' entries (light), so the form can prefill —
            // a teacher's last salary, a location's rent and landlord — and
            // warn when a teacher is already paid for the chosen month.
            const history = (await pool.query(
                `SELECT id, category, location_id, teacher_id, paid_to, amount::float AS amount, payment_mode, for_month,
                        to_char(expense_date, 'YYYY-MM-DD') AS expense_date
                   FROM expenses WHERE is_deleted = false AND expense_date >= CURRENT_DATE - INTERVAL '13 months'
                  ORDER BY expense_date DESC, id DESC LIMIT 1500`)).rows;
            res.json({ categories, recurring: RECURRING, payment_modes: PAYMENT_MODES, locations, teachers, paid_to: paidTo, due, history, this_month: thisMonth });
        } catch (error) {
            console.error('Error loading expense options:', error);
            res.status(500).json({ message: 'Server error loading expenses.' });
        }
    });

    app.get('/api/expenses', ensureAdmin, async (req, res) => {
        try {
            const where = ['e.is_deleted = false'], vals = [];
            const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
            if (/^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '')) add('e.expense_date >= ?', req.query.from);
            if (/^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '')) add('e.expense_date <= ?', req.query.to);
            if (req.query.category) add('e.category = ?', String(req.query.category));
            if (req.query.location_id) add('e.location_id = ?', Number(req.query.location_id));
            if (req.query.teacher_id) add('e.teacher_id = ?', Number(req.query.teacher_id));
            if (req.query.payment_mode) add('e.payment_mode = ?', String(req.query.payment_mode));
            if (req.query.q) add(`(e.particulars ILIKE ? OR e.paid_to ILIKE $${vals.length + 1} OR e.reference_no ILIKE $${vals.length + 1} OR e.notes ILIKE $${vals.length + 1})`, `%${req.query.q}%`);
            const rows = (await pool.query(`${EXPENSE_SELECT} WHERE ${where.join(' AND ')} ORDER BY e.expense_date DESC, e.id DESC`, vals)).rows.map(expenseView);
            const sum = (list) => Math.round(list.reduce((t, r) => t + r.amount, 0) * 100) / 100;
            const group = (key) => {
                const m = new Map();
                for (const r of rows) { const k = key(r) || '—'; const g = m.get(k) || { key: k, total: 0, count: 0 }; g.total += r.amount; g.count++; m.set(k, g); }
                return [...m.values()].map(g => ({ ...g, total: Math.round(g.total * 100) / 100 })).sort((a, b) => b.total - a.total);
            };
            res.json({
                rows, total: sum(rows), count: rows.length,
                by_category: group(r => r.category), by_month: group(r => monthOf(r.expense_date)).sort((a, b) => a.key.localeCompare(b.key)),
                by_location: group(r => r.location_name), by_mode: group(r => r.payment_mode),
                is_super_admin: req.session.user.is_super_admin === true,
            });
        } catch (error) {
            console.error('Error listing expenses:', error);
            res.status(500).json({ message: 'Server error listing expenses.' });
        }
    });

    // Fields from the form (multipart): validated, then saved.
    const expenseFields = (b) => {
        const amount = Math.round(Number(String(b.amount || '').replace(/[,₹\s]/g, '')) * 100) / 100;
        const date = String(b.expense_date || '');
        const errors = [];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('Choose the date of purchase / payment.');
        else if (date > isoAddDays(todayIso(), 1)) errors.push('The date cannot be in the future.');
        if (!String(b.category || '').trim()) errors.push('Choose a category.');
        if (!String(b.particulars || '').trim()) errors.push('Enter the particulars (what was bought or paid for).');
        if (!(amount > 0)) errors.push('Enter the amount.');
        if (b.for_month && !/^\d{4}-\d{2}$/.test(String(b.for_month))) errors.push('"For month" must be a month.');
        const num = (v) => (v === undefined || v === null || v === '' || v === 'null' ? null : Number(v) || null);
        return { errors, f: {
            expense_date: date, category: String(b.category || '').trim().slice(0, 80), particulars: String(b.particulars || '').trim(),
            amount, paid_to: String(b.paid_to || '').trim().slice(0, 200) || null, payment_mode: String(b.payment_mode || '').trim().slice(0, 30) || null,
            location_id: num(b.location_id), teacher_id: num(b.teacher_id), for_month: String(b.for_month || '').trim() || null,
            reference_no: String(b.reference_no || '').trim().slice(0, 100) || null, notes: String(b.notes || '').trim() || null,
        } };
    };
    // Same day, category, amount and payee already entered: ask before saving twice.
    const duplicateOf = async (f, exceptId = 0) => (await pool.query(
        `SELECT id, particulars, created_by_name FROM expenses WHERE is_deleted = false AND id <> $1 AND expense_date = $2
            AND category = $3 AND amount = $4 AND LOWER(COALESCE(paid_to, '')) = LOWER(COALESCE($5, '')) LIMIT 1`,
        [exceptId, f.expense_date, f.category, f.amount, f.paid_to])).rows[0];

    app.post('/api/expenses', ensureAdmin, uploadExpenseDoc.single('reference'), async (req, res) => {
        try {
            const { errors, f } = expenseFields(req.body);
            if (errors.length) return res.status(400).json({ message: errors.join(' ') });
            const dup = req.body.confirm_duplicate === 'yes' ? null : await duplicateOf(f);
            if (dup) return res.status(409).json({ duplicate: true, message: `This looks already entered: "${dup.particulars}"${dup.created_by_name ? ` by ${dup.created_by_name}` : ''} — same date, category, amount and payee. Save it again?` });
            const me = req.session.user;
            const row = (await pool.query(
                `INSERT INTO expenses (expense_date, category, particulars, amount, paid_to, payment_mode, location_id, teacher_id,
                                       for_month, reference_no, notes, reference_url, reference_name, created_by, created_by_name)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
                [f.expense_date, f.category, f.particulars, f.amount, f.paid_to, f.payment_mode, f.location_id, f.teacher_id,
                 f.for_month, f.reference_no, f.notes, req.file ? `/uploads/expenses/${req.file.filename}` : null,
                 req.file ? req.file.originalname : null, me.id, me.name])).rows[0];
            res.status(201).json(expenseView((await pool.query(`${EXPENSE_SELECT} WHERE e.id = $1`, [row.id])).rows[0]));
        } catch (error) {
            console.error('Error adding expense:', error);
            res.status(500).json({ message: 'Server error adding the expense.' });
        }
    });

    app.put('/api/expenses/:id', ensureAdmin, uploadExpenseDoc.single('reference'), async (req, res) => {
        try {
            const id = Number(req.params.id);
            const cur = (await pool.query('SELECT * FROM expenses WHERE id = $1 AND is_deleted = false', [id])).rows[0];
            if (!cur) return res.status(404).json({ message: 'Expense not found.' });
            const { errors, f } = expenseFields(req.body);
            if (errors.length) return res.status(400).json({ message: errors.join(' ') });
            const dup = req.body.confirm_duplicate === 'yes' ? null : await duplicateOf(f, id);
            if (dup) return res.status(409).json({ duplicate: true, message: `Another entry has the same date, category, amount and payee ("${dup.particulars}"). Save anyway?` });
            const ref = req.file ? [`/uploads/expenses/${req.file.filename}`, req.file.originalname]
                : req.body.remove_reference === 'yes' ? [null, null] : [cur.reference_url, cur.reference_name];
            await pool.query(
                `UPDATE expenses SET expense_date=$1, category=$2, particulars=$3, amount=$4, paid_to=$5, payment_mode=$6, location_id=$7,
                        teacher_id=$8, for_month=$9, reference_no=$10, notes=$11, reference_url=$12, reference_name=$13,
                        updated_by=$14, updated_by_name=$15, updated_at=NOW() WHERE id=$16`,
                [f.expense_date, f.category, f.particulars, f.amount, f.paid_to, f.payment_mode, f.location_id, f.teacher_id,
                 f.for_month, f.reference_no, f.notes, ref[0], ref[1], req.session.user.id, req.session.user.name, id]);
            res.json(expenseView((await pool.query(`${EXPENSE_SELECT} WHERE e.id = $1`, [id])).rows[0]));
        } catch (error) {
            console.error('Error updating expense:', error);
            res.status(500).json({ message: 'Server error updating the expense.' });
        }
    });

    app.delete('/api/expenses/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const r = await pool.query(`UPDATE expenses SET is_deleted = true, deleted_at = NOW(), deleted_by_name = $1 WHERE id = $2 AND is_deleted = false`,
                [req.session.user.name, Number(req.params.id)]);
            if (!r.rowCount) return res.status(404).json({ message: 'Expense not found.' });
            res.json({ ok: true });
        } catch (error) {
            console.error('Error deleting expense:', error);
            res.status(500).json({ message: 'Server error deleting the expense.' });
        }
    });

    // --- Accounts summary (super admin) ------------------------------------------
    // Money in (fee payments approved, by the day paid) against money out
    // (expenses, by date), month by month, with the breakdowns behind them.
    app.get('/api/accounts/summary', ensureSuperAdmin, async (req, res) => {
        try {
            const today = todayIso();
            const to = /^\d{4}-\d{2}$/.test(req.query.to || '') ? req.query.to : monthOf(today);
            let from = /^\d{4}-\d{2}$/.test(req.query.from || '') ? req.query.from : null;
            if (!from) { const d = new Date(`${to}-01T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 5); from = d.toISOString().slice(0, 7); }
            if (from > to) return res.status(400).json({ message: 'The start month is after the end month.' });
            const months = [];
            for (let d = new Date(`${from}-01T12:00:00Z`); d.toISOString().slice(0, 7) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
            const start = `${from}-01`;
            const endD = new Date(`${to}-01T12:00:00Z`); endD.setUTCMonth(endD.getUTCMonth() + 1); endD.setUTCDate(0);
            const end = endD.toISOString().slice(0, 10);

            const income = (await pool.query(
                `SELECT to_char((COALESCE(p.paid_at, p.approved_at, p.payment_date::timestamptz) AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM') AS month,
                        COALESCE(p.payment_method, 'Other') AS method, p.amount::float AS amount,
                        COALESCE(l.name, 'Not set') AS location, CASE WHEN i.charge_id IS NOT NULL THEN 'Extra bills' ELSE 'Monthly fees' END AS kind
                   FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
                   LEFT JOIN batches b ON b.id = i.batch_id LEFT JOIN locations l ON l.id = b.location_id
                  WHERE p.status = 'approved'
                    AND (COALESCE(p.paid_at, p.approved_at, p.payment_date::timestamptz) AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2`,
                [start, end])).rows;
            const spend = (await pool.query(
                `SELECT to_char(e.expense_date, 'YYYY-MM') AS month, e.category, e.amount::float AS amount,
                        COALESCE(l.name, 'Not set') AS location, COALESCE(e.payment_mode, 'Other') AS method
                   FROM expenses e LEFT JOIN locations l ON l.id = e.location_id
                  WHERE e.is_deleted = false AND e.expense_date BETWEEN $1 AND $2`, [start, end])).rows;
            const billed = (await pool.query(
                `SELECT to_char(issue_date, 'YYYY-MM') AS month, SUM(amount)::float AS amount FROM invoices
                  WHERE issue_date BETWEEN $1 AND $2 GROUP BY 1`, [start, end])).rows;
            const outstanding = (await pool.query(
                `SELECT COALESCE(SUM(i.amount), 0)::float AS amount, COUNT(*)::int AS bills, COUNT(DISTINCT i.student_id)::int AS students
                   FROM invoices i JOIN users u ON u.id = i.student_id
                  WHERE LOWER(COALESCE(i.status, '')) <> 'paid' AND u.is_deleted = false`)).rows[0];
            const people = (await pool.query(
                `SELECT COUNT(*) FILTER (WHERE LOWER(TRIM(role)) = 'student' AND (status IS NULL OR LOWER(status) = 'active'))::int AS students,
                        COUNT(*) FILTER (WHERE LOWER(TRIM(role)) = 'teacher')::int AS teachers,
                        COUNT(*) FILTER (WHERE LOWER(TRIM(role)) = 'student' AND date_of_joining BETWEEN $1 AND $2)::int AS joined
                   FROM users WHERE is_deleted = false`, [start, end])).rows[0];

            const r2 = (n) => Math.round(n * 100) / 100;
            const sumBy = (list, key) => {
                const m = new Map();
                for (const x of list) m.set(x[key], (m.get(x[key]) || 0) + x.amount);
                return [...m.entries()].map(([k, v]) => ({ key: k, total: r2(v) })).sort((a, b) => b.total - a.total);
            };
            const monthly = months.map(m => {
                const inc = income.filter(x => x.month === m).reduce((t, x) => t + x.amount, 0);
                const exp = spend.filter(x => x.month === m).reduce((t, x) => t + x.amount, 0);
                const bill = (billed.find(b => b.month === m) || {}).amount || 0;
                return { month: m, billed: r2(bill), collected: r2(inc), expenses: r2(exp), net: r2(inc - exp) };
            });
            const totalIn = r2(income.reduce((t, x) => t + x.amount, 0));
            const totalOut = r2(spend.reduce((t, x) => t + x.amount, 0));
            const locs = [...new Set([...income.map(x => x.location), ...spend.map(x => x.location)])];
            res.json({
                from, to, months: monthly,
                totals: { collected: totalIn, expenses: totalOut, net: r2(totalIn - totalOut),
                    margin: totalIn ? Math.round(((totalIn - totalOut) / totalIn) * 100) : null,
                    billed: r2(monthly.reduce((t, m) => t + m.billed, 0)) },
                expenses_by_category: sumBy(spend, 'category'),
                income_by_kind: sumBy(income, 'kind'),
                income_by_method: sumBy(income, 'method'),
                by_location: locs.map(l => {
                    const i = r2(income.filter(x => x.location === l).reduce((t, x) => t + x.amount, 0));
                    const e = r2(spend.filter(x => x.location === l).reduce((t, x) => t + x.amount, 0));
                    return { location: l, collected: i, expenses: e, net: r2(i - e) };
                }).sort((a, b) => b.collected - a.collected),
                outstanding: { ...outstanding, amount: r2(outstanding.amount) },
                people,
            });
        } catch (error) {
            console.error('Error building accounts summary:', error);
            res.status(500).json({ message: 'Server error building the summary.' });
        }
    });

    // GET /api/salaries - List all salary configs
    app.get('/api/salaries', ensureSuperAdmin, async (req, res) => {
        try {
            const result = await pool.query(`
                SELECT s.*, u.name as employee_name, u.email as employee_email, u.role as employee_role
                FROM salaries s
                LEFT JOIN users u ON s.user_id = u.id
                ORDER BY s.created_at DESC
            `);
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching salaries:', error);
            res.status(500).json({ message: 'Server error fetching salaries.' });
        }
    });

    // POST /api/salaries - Create salary config
    app.post('/api/salaries', ensureSuperAdmin, async (req, res) => {
        try {
            const { user_id, role, base_salary, payment_frequency, bank_account_name, bank_account_number, bank_ifsc, upi_id } = req.body;
            const result = await pool.query(
                `INSERT INTO salaries (user_id, role, base_salary, payment_frequency, bank_account_name, bank_account_number, bank_ifsc, upi_id)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
                [user_id, role, base_salary, payment_frequency || 'Monthly', bank_account_name, bank_account_number, bank_ifsc, upi_id]
            );
            res.status(201).json(result.rows[0]);

            // Notify employee (fire-and-forget)
            if (user_id) {
                createNotificationForUser(
                    user_id,
                    'Salary Config Added',
                    'A salary configuration has been created for your account.',
                    'Info'
                );
            }
        } catch (error) {
            console.error('Error creating salary:', error);
            res.status(500).json({ message: 'Server error creating salary.' });
        }
    });

    // PUT /api/salaries/:id - Update salary config
    app.put('/api/salaries/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { user_id, role, base_salary, payment_frequency, bank_account_name, bank_account_number, bank_ifsc, upi_id } = req.body;
            const result = await pool.query(
                `UPDATE salaries SET user_id = $1, role = $2, base_salary = $3, payment_frequency = $4,
                 bank_account_name = $5, bank_account_number = $6, bank_ifsc = $7, upi_id = $8, updated_at = NOW()
                 WHERE id = $9 RETURNING *`,
                [user_id, role, base_salary, payment_frequency, bank_account_name, bank_account_number, bank_ifsc, upi_id, id]
            );
            if (result.rows.length === 0) return res.status(404).json({ message: 'Salary config not found' });
            res.json(result.rows[0]);

            // Notify employee (fire-and-forget)
            if (user_id) {
                createNotificationForUser(
                    user_id,
                    'Salary Config Updated',
                    'Your salary configuration has been updated.',
                    'Info'
                );
            }
        } catch (error) {
            console.error('Error updating salary:', error);
            res.status(500).json({ message: 'Server error updating salary.' });
        }
    });

    // DELETE /api/salaries/:id - Delete salary config
    app.delete('/api/salaries/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const result = await pool.query('DELETE FROM salaries WHERE id = $1 RETURNING id', [id]);
            if (result.rows.length === 0) return res.status(404).json({ message: 'Salary config not found' });
            res.json({ message: 'Salary config deleted successfully' });
        } catch (error) {
            console.error('Error deleting salary:', error);
            res.status(500).json({ message: 'Server error deleting salary.' });
        }
    });

    // GET /api/salary-payments - List all salary payments
    app.get('/api/salary-payments', ensureSuperAdmin, async (req, res) => {
        try {
            const result = await pool.query(`
                SELECT sp.*, u.name as employee_name, u.email as employee_email
                FROM salary_payments sp
                LEFT JOIN users u ON sp.user_id = u.id
                ORDER BY sp.payment_date DESC, sp.created_at DESC
            `);
            res.json(result.rows);
        } catch (error) {
            console.error('Error fetching salary payments:', error);
            res.status(500).json({ message: 'Server error fetching salary payments.' });
        }
    });

    // POST /api/salary-payments - Record a salary payment
    app.post('/api/salary-payments', ensureSuperAdmin, async (req, res) => {
        try {
            const { salary_id, user_id, amount, payment_date, payment_method, transaction_id, payment_period, notes, status } = req.body;
            const result = await pool.query(
                `INSERT INTO salary_payments (salary_id, user_id, amount, payment_date, payment_method, transaction_id, payment_period, notes, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
                [salary_id, user_id, amount, payment_date, payment_method, transaction_id, payment_period, notes, status || 'paid']
            );
            res.status(201).json(result.rows[0]);

            // Notify employee (fire-and-forget)
            if (user_id) {
                createNotificationForUser(
                    user_id,
                    'Salary Paid',
                    `Your salary payment of INR ${amount} has been recorded.`,
                    'Success'
                );
            }
        } catch (error) {
            console.error('Error recording salary payment:', error);
            res.status(500).json({ message: 'Server error recording salary payment.' });
        }
    });

    // PUT /api/salary-payments/:id - Update a salary payment
    app.put('/api/salary-payments/:id', ensureSuperAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            const { amount, payment_date, payment_method, transaction_id, payment_period, notes, status } = req.body;
            const result = await pool.query(
                `UPDATE salary_payments SET amount = $1, payment_date = $2, payment_method = $3,
                 transaction_id = $4, payment_period = $5, notes = $6, status = $7, updated_at = NOW()
                 WHERE id = $8 RETURNING *`,
                [amount, payment_date, payment_method, transaction_id, payment_period, notes, status, id]
            );
            if (result.rows.length === 0) return res.status(404).json({ message: 'Salary payment not found' });
            res.json(result.rows[0]);

            // Notify employee (fire-and-forget)
            const updated = result.rows[0];
            if (updated.user_id) {
                createNotificationForUser(
                    updated.user_id,
                    'Salary Payment Updated',
                    `Your salary payment record has been updated. Status: ${updated.status || status || 'updated'}.`,
                    'Info'
                );
            }
        } catch (error) {
            console.error('Error updating salary payment:', error);
            res.status(500).json({ message: 'Server error updating salary payment.' });
        }
    });

    // GET /api/salaries/:userId/summary - Salary summary for a user
    app.get('/api/salaries/:userId/summary', ensureSuperAdmin, async (req, res) => {
        try {
            const { userId } = req.params;
            const salaryResult = await pool.query(
                `SELECT s.*, u.name as employee_name FROM salaries s LEFT JOIN users u ON s.user_id = u.id WHERE s.user_id = $1`,
                [userId]
            );
            const paymentsResult = await pool.query(
                `SELECT * FROM salary_payments WHERE user_id = $1 ORDER BY payment_date DESC`,
                [userId]
            );
            res.json({
                salary: salaryResult.rows[0] || null,
                payments: paymentsResult.rows,
                total_paid: paymentsResult.rows.reduce((sum, p) => sum + parseFloat(p.amount || 0), 0),
            });
        } catch (error) {
            console.error('Error fetching salary summary:', error);
            res.status(500).json({ message: 'Server error fetching salary summary.' });
        }
    });

    // --- Serve the Flutter web app (mobile UI) at /app ---
    // Same codebase as the Android app, compiled for the web so iOS (and any)
    // browsers get the identical mobile UI. Served same-origin, so no CORS needed.
    // Must be registered BEFORE the React catch-all below.
    const appWebPath = path.join(__dirname, '..', 'app_web');
    if (fs.existsSync(appWebPath)) {
        // no-cache: assets must be revalidated every load (via ETag), so a new
        // deploy is picked up immediately instead of Safari/other browsers serving
        // a stale main.dart.js. Cheap (304 when unchanged); no service worker here.
        const noCache = (res) => res.setHeader('Cache-Control', 'no-cache');
        app.use('/app', express.static(appWebPath, { setHeaders: noCache }));
        // Flutter web uses client-side routing; send its index.html for /app/* deep links.
        app.get('/app/*', (req, res) => {
            noCache(res);
            res.sendFile(path.join(appWebPath, 'index.html'));
        });
        app.get('/app', (req, res) => {
            noCache(res);
            res.sendFile(path.join(appWebPath, 'index.html'));
        });
    }

    // --- Serve Static Files (React Frontend) ---
    const distPath = path.join(__dirname, '..', 'dist');
    app.use(express.static(distPath));

    // An unknown /api/... path must answer JSON. Before this, it fell through to the
    // React page below, so the browser got HTML where it expected data and failed with
    // "Unexpected token '<'" (2026-10-09: GET /api/batches/:id did not exist).
    app.use('/api', (req, res) => {
        res.status(404).json({ message: `Unknown API endpoint: ${req.method} /api${req.path}` });
    });

    // Each marketing page gets its own title, description and link preview in
    // the HTML itself: the site is one app, so without this Google results and
    // WhatsApp/Facebook link previews showed the homepage text for every page.
    const PAGE_META = {
        '/online-bharatanatyam-classes': {
            title: 'Online Bharatanatyam Classes for Kids & Adults | Live Classes Worldwide – Nadanaloga',
            description: 'Learn Bharatanatyam online in live interactive classes with Nadanaloga Fine Arts Academy (since 2008). Beginner to advanced, kids and adults, flexible timings for India, USA, UK, UAE, Singapore. Book a free 30-minute demo.',
        },
        '/online-carnatic-vocal-classes': {
            title: 'Online Carnatic Vocal Classes | Live Carnatic Music Lessons Worldwide – Nadanaloga',
            description: 'Live online Carnatic vocal classes with Nadanaloga Fine Arts Academy: voice culture, shruti, swaras, ragas, varnams and kritis. Kids and adults, beginner to advanced. Book a free 30-minute demo.',
        },
        '/online-classes-india': {
            title: 'Online Bharatanatyam & Carnatic Vocal Classes in India | Tamil Nadu & All States – Nadanaloga',
            description: 'Live online Bharatanatyam and Carnatic vocal classes for families across India – Coimbatore, Madurai, Trichy, Salem, Bengaluru, Hyderabad and more. Since 2008. Book a free 30-minute demo.',
        },
        '/online-classes-for-nri': {
            title: 'Bharatanatyam & Carnatic Classes Online for NRI Families | USA, UK, Canada, UAE – Nadanaloga',
            description: 'Keep your culture alive, wherever you live. Live online Bharatanatyam and Carnatic vocal classes for Indian families abroad, timed for your time zone, billed in your currency. Book a free 30-minute demo.',
        },
    };
    let indexHtmlCache = { mtime: 0, html: '' };
    const indexHtml = () => {
        const file = path.join(distPath, 'index.html');
        const mtime = fs.statSync(file).mtimeMs;
        if (mtime !== indexHtmlCache.mtime) indexHtmlCache = { mtime, html: fs.readFileSync(file, 'utf8') };
        return indexHtmlCache.html;
    };
    const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

    // Catch-all handler: send back React's index.html file for any non-API routes
    app.get('*', (req, res) => {
        const clean = req.path.replace(/\/+$/, '') || '/';
        const meta = PAGE_META[clean];
        // Admin and app pages need no search treatment.
        if (/^\/(admin|dashboard|parent|teacher|app)(\/|$)/.test(clean)) return res.sendFile(path.join(distPath, 'index.html'));
        try {
            // Every public page names ITSELF as the canonical address (it was
            // the homepage for all, telling Google the course pages were copies).
            const url = `https://nadanaloga.com${clean === '/' ? '/' : clean}`;
            let html = indexHtml()
                .replace(/(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${url}$2`)
                .replace(/(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${url}$2`);
            if (meta) html = html
                .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(meta.title)}</title>`)
                .replace(/(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${esc(meta.description)}$2`)
                .replace(/(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${esc(meta.title)}$2`)
                .replace(/(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${esc(meta.description)}$2`)
                .replace(/(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${esc(meta.title)}$2`)
                .replace(/(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${esc(meta.description)}$2`);
            res.set('Cache-Control', 'no-cache');
            res.type('html').send(html);
        } catch (e) {
            res.sendFile(path.join(distPath, 'index.html'));
        }
    });

    // Global error handler — return JSON instead of HTML for API errors
    app.use((err, req, res, _next) => {
        console.error('[Server Error]', err.stack || err);
        if (req.path.startsWith('/api')) {
            res.status(500).json({ message: 'Internal server error.' });
        } else {
            res.status(500).send('Internal Server Error');
        }
    });

    // --- Start Server ---
    app.listen(PORT, () => {
        console.log(`[Server] Running on http://localhost:${PORT}`);
        console.log(`[Server] CORS is configured to allow requests from: ${whitelist.join(', ')}`);
        console.log(`[Server] Serving static files from: ${distPath}`);

        // Daily fee reminders. No external scheduler/cron dependency: run shortly
        // after startup, then every 6 hours. The per-invoice last_reminder_date
        // guard keeps it to at most one reminder per invoice per day regardless of
        // how often this fires (restarts, the 6-hour cadence, manual triggers).
        const SIX_HOURS = 6 * 60 * 60 * 1000;
        const safeRun = async () => {
            // Generate this month's invoices first (idempotent), then chase unpaid ones.
            await generateMonthlyInvoices().catch(e => console.error('[MonthlyInvoices] run failed:', e.message));
            await runFeeReminders().catch(e => console.error('[FeeReminders] run failed:', e.message));
            await runMakeupReminders().catch(e => console.error('[Makeup] reminders failed:', e.message));
        };
        setTimeout(safeRun, 60 * 1000); // 1 min after startup
        setInterval(safeRun, SIX_HOURS);

        // Families who could not sign in with the default password (once).
        setTimeout(() => repairUnusableLogins(), 20 * 1000);

        // Instagram reels: shortly after startup, then hourly.
        setTimeout(() => syncInstagram().catch(() => {}), 30 * 1000);
        setInterval(() => syncInstagram().catch(() => {}), 60 * 60 * 1000);

        // Banners dated for later: announce each on its first day.
        setTimeout(() => sendBannerNotifications().catch(() => {}), 45 * 1000);
        setInterval(() => sendBannerNotifications().catch(() => {}), 60 * 60 * 1000);
    });
}

// Start the server
startServer().catch(err => {
    console.error("FATAL: Failed to start server:", err);
    process.exit(1);
});
