// Shared layout for the "live online classes" marketing landing pages
// (/online-bharatanatyam-classes, /online-carnatic-vocal-classes,
// /online-classes-india, /online-classes-for-nri). Each page passes its own
// copy; the sections, styling, demo modal and WhatsApp link live here so the
// four pages stay consistent.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Video,
  Globe,
  TrendingUp,
  Clock,
  Calendar,
  MessageCircle,
  CheckCircle2,
  Users,
  Award,
  Heart,
  Sparkles,
  Laptop,
  UserCheck,
  CalendarCheck,
  PlayCircle,
  ChevronDown,
  Mail,
  Wallet,
  Music,
  Mic,
} from 'lucide-react';
import DemoBookingModal, { type DemoBookingData } from '../DemoBookingModal';
import { createDemoBooking } from '../../api';

// Same number the site's floating WhatsApp button uses.
export const WHATSAPP_NUMBER = '919566866588';
export const ENQUIRY_EMAIL = 'nadanaloga2026@gmail.com';

export type OnlineCourseKey = 'bharatanatyam' | 'vocal';

export interface LandingFAQ {
  q: string;
  a: string;
}

export interface OnlineLandingConfig {
  /** document.title */
  pageTitle: string;
  /** <meta name="description"> */
  metaDescription: string;
  /** Small label above the headline */
  eyebrow: string;
  headline: React.ReactNode;
  /** Two-line intro under the headline */
  intro: string;
  /** Text sent in the prefilled WhatsApp message */
  whatsappMessage: string;
  /** Which syllabus blocks to show in "What you will learn" */
  courses: OnlineCourseKey[];
  /** Hero background photo */
  heroImage: string;
  /** Extra "Why Nadanaloga" points shown before the shared ones */
  whyExtra?: { title: string; text: string }[];
  /** Optional block of place names, e.g. cities / countries we teach */
  places?: { title: string; items: string[] };
  /** Time-zone columns for the timings table */
  timezones: TimezoneKey[];
  timingsNote?: string;
  feesText: string;
  faqs: LandingFAQ[];
  finalHeadline: string;
}

/* ------------------------------------------------------------------ */
/* Time zones                                                           */
/* ------------------------------------------------------------------ */

export type TimezoneKey = 'IST' | 'ET' | 'UK' | 'UAE' | 'SGT';

// Offsets from IST in minutes, using standard (winter) time for US/UK.
const TZ: Record<TimezoneKey, { label: string; sub: string; offsetFromIst: number }> = {
  IST: { label: 'India', sub: 'IST', offsetFromIst: 0 },
  ET: { label: 'US East', sub: 'ET', offsetFromIst: -(10 * 60 + 30) },
  UK: { label: 'UK', sub: 'GMT', offsetFromIst: -(5 * 60 + 30) },
  UAE: { label: 'UAE', sub: 'GST', offsetFromIst: -90 },
  SGT: { label: 'Singapore', sub: 'SGT', offsetFromIst: 150 },
};

// Sample IST start times, in minutes after midnight.
const SAMPLE_IST_SLOTS = [6 * 60 + 30, 7 * 60 + 30, 17 * 60 + 30, 19 * 60, 20 * 60 + 30, 21 * 60 + 30];
const SLOT_LABEL = (istMinutes: number) => (istMinutes < 12 * 60 ? 'Morning batch' : istMinutes < 20 * 60 ? 'Evening batch' : 'Late evening batch');

const formatClock = (minutesFromMidnight: number) => {
  let dayShift = 0;
  let m = minutesFromMidnight;
  while (m < 0) { m += 1440; dayShift -= 1; }
  while (m >= 1440) { m -= 1440; dayShift += 1; }
  const h24 = Math.floor(m / 60);
  const mm = m % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const ampm = h24 < 12 ? 'AM' : 'PM';
  return { text: `${h12}:${mm.toString().padStart(2, '0')} ${ampm}`, dayShift };
};

/* ------------------------------------------------------------------ */
/* Static content shared by every page                                  */
/* ------------------------------------------------------------------ */

const SYLLABUS: Record<OnlineCourseKey, { title: string; icon: React.ReactNode; detailPath: string; items: { name: string; text: string }[] }> = {
  bharatanatyam: {
    title: 'Bharatanatyam',
    icon: <Music className="w-6 h-6" />,
    detailPath: '/courses/bharatanatyam',
    items: [
      { name: 'Adavus', text: 'The basic steps of Bharatanatyam, learnt one by one and then in combinations.' },
      { name: 'Mudras', text: 'Single- and double-hand gestures (hastas) and what they mean.' },
      { name: 'Posture & aramandi', text: 'Correct body alignment, aramandi and footwork, corrected live on camera.' },
      { name: 'Rhythm & talam', text: 'Keeping time with the talam and the jathis that drive the dance.' },
      { name: 'Abhinaya', text: 'Facial expression and storytelling, the expressive side of the art.' },
      { name: 'Items & choreography', text: 'Traditional items such as Alarippu, Jatiswaram and Varnam as students progress.' },
    ],
  },
  vocal: {
    title: 'Carnatic Vocal',
    icon: <Mic className="w-6 h-6" />,
    detailPath: '/courses/classical-vocal',
    items: [
      { name: 'Voice culture', text: 'Breathing, voice production and healthy singing habits.' },
      { name: 'Shruti', text: 'Singing in tune with the shruti (drone) and building pitch accuracy.' },
      { name: 'Swaras & varisais', text: 'Sarali varisai, janta varisai and other foundation exercises.' },
      { name: 'Ragas & talas', text: 'Understanding ragas and keeping talam while singing.' },
      { name: 'Varnams', text: 'Learning varnams to strengthen technique and raga knowledge.' },
      { name: 'Kritis & compositions', text: 'Kritis and other compositions of the great composers.' },
    ],
  },
};

const BASE_WHY = [
  { icon: <Award className="w-6 h-6" />, title: 'Since 2008', text: 'A Chennai academy with 18+ years of teaching classical arts, led by Managing Director Mrs. B. Tamil Thendral.' },
  { icon: <Users className="w-6 h-6" />, title: '500+ students', text: 'Children and adults learning with us, in our Chennai branches and online.' },
  { icon: <Video className="w-6 h-6" />, title: 'Truly live classes', text: 'Real-time, interactive lessons in small groups or one-to-one: the teacher sees, hears and corrects you.' },
  { icon: <TrendingUp className="w-6 h-6" />, title: 'Beginner to advanced', text: 'A structured syllabus, so complete beginners and experienced students both find the right level.' },
  { icon: <Clock className="w-6 h-6" />, title: 'Flexible timings', text: 'Morning, evening and weekend batches; we fix a timing that works in your time zone.' },
  { icon: <Heart className="w-6 h-6" />, title: 'Make-up classes', text: 'Missed a class? The academy arranges make-up classes so you do not fall behind.' },
];

const STEPS = [
  { icon: <CalendarCheck className="w-6 h-6" />, title: 'Book a free demo', text: 'Fill the short form or message us on WhatsApp. The 30-minute demo is free.' },
  { icon: <UserCheck className="w-6 h-6" />, title: 'Meet the teacher live', text: 'Attend the demo online, meet your teacher and ask anything about the course.' },
  { icon: <Calendar className="w-6 h-6" />, title: 'Choose batch & timing', text: 'Pick a group batch or one-to-one classes at a time that suits your time zone.' },
  { icon: <PlayCircle className="w-6 h-6" />, title: 'Start learning', text: 'Join every class live from home and grow step by step with your teacher.' },
];

const TEACHERS: Record<'founder' | OnlineCourseKey, { name: string; role: string; years: number; image: string }[]> = {
  founder: [
    { name: 'Mrs. B. Tamil Thendral', role: 'Founder & Managing Director', years: 15, image: 'Mrs.B.TamilThendral_Managing Director.jpeg' },
  ],
  bharatanatyam: [
    { name: 'Mrs. Geetha', role: 'Bharatanatyam Instructor', years: 14, image: 'Mrs.Geetha_Bharatahanatyam.jpeg' },
    { name: 'Mrs. M. Shri Bhuvaneshwari', role: 'Bharatanatyam Instructor', years: 11, image: 'Mrs.M.shri bhuvaneshwari_Bharathanatyam,B.sc.jpeg' },
    { name: 'Mrs. Reshma Balasubramani', role: 'Bharatanatyam Instructor', years: 9, image: 'Mrs.Reshma Balasubramani_bharathanatyam.jpeg' },
    { name: 'Ms. Subhashini', role: 'Bharatanatyam Instructor', years: 8, image: 'Subhashini_bharathanatyam.jpeg' },
  ],
  vocal: [
    { name: 'Mrs. Kasthuri', role: 'Carnatic Vocal Instructor', years: 12, image: 'Mrs.Kasthuri_Vocal.jpeg' },
    { name: 'Ms. Aishwarya', role: 'Carnatic Vocal Instructor', years: 10, image: 'Aishwarya_vocal.jpeg' },
  ],
};

const PERFORMANCE_PHOTOS = [
  { src: '/danceImages/responsive/large/EGM_7361_DxO.webp', alt: 'Nadanaloga students performing Bharatanatyam on stage' },
  { src: '/danceImages/responsive/large/PRAP3795_DxO.webp', alt: 'Bharatanatyam performance by Nadanaloga students' },
  { src: '/danceImages/responsive/large/EGM_7524_DxO.webp', alt: 'Student in traditional Bharatanatyam costume' },
  { src: '/danceImages/responsive/large/DSC03395_DxO.webp', alt: 'Bharatanatyam postures by Nadanaloga students' },
  { src: '/danceImages/responsive/large/EGM_7745_DxO.webp', alt: 'Nadanaloga annual day performance' },
  { src: '/danceImages/responsive/large/PRAP4509_DxO.webp', alt: 'Group classical dance performance' },
];

/* ------------------------------------------------------------------ */
/* Small building blocks                                                */
/* ------------------------------------------------------------------ */

const SectionHeading: React.FC<{ kicker: string; title: React.ReactNode; sub?: string }> = ({ kicker, title, sub }) => (
  <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-12">
    <p className="text-xs sm:text-sm font-semibold uppercase tracking-widest text-pink-600 dark:text-pink-400 mb-2">{kicker}</p>
    <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gray-900 dark:text-white leading-tight">{title}</h2>
    {sub && <p className="mt-3 text-sm sm:text-base md:text-lg text-gray-600 dark:text-gray-300">{sub}</p>}
  </div>
);

const Gradient: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="bg-gradient-to-r from-indigo-600 to-pink-600 dark:from-indigo-400 dark:to-pink-400 bg-clip-text text-transparent">{children}</span>
);

const WhatsAppGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.06 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.48.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.08 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.31l-.34-.2-3.57.94.95-3.48-.22-.36a9.39 9.39 0 0 1-1.44-5.01c0-5.19 4.23-9.42 9.43-9.42 2.52 0 4.88.98 6.66 2.76a9.36 9.36 0 0 1 2.76 6.67c0 5.2-4.23 9.42-9.42 9.42zm8.02-17.44A11.27 11.27 0 0 0 12.05.75C5.8.75.72 5.83.72 12.08c0 2 .52 3.95 1.52 5.66L.62 23.25l5.64-1.48a11.3 11.3 0 0 0 5.78 1.48h.01c6.25 0 11.33-5.08 11.33-11.33 0-3.03-1.18-5.87-3.31-8z" />
  </svg>
);

const FAQItemRow: React.FC<{ item: LandingFAQ; open: boolean; onToggle: () => void }> = ({ item, open, onToggle }) => (
  <div className="border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 overflow-hidden">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="w-full flex items-center justify-between gap-4 text-left px-4 sm:px-6 py-4 font-semibold text-gray-900 dark:text-white"
    >
      <span>{item.q}</span>
      <ChevronDown className={`w-5 h-5 flex-shrink-0 text-pink-600 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
    {open && <p className="px-4 sm:px-6 pb-5 -mt-1 text-sm sm:text-base text-gray-600 dark:text-gray-300 leading-relaxed">{item.a}</p>}
  </div>
);

/* ------------------------------------------------------------------ */
/* Main component                                                       */
/* ------------------------------------------------------------------ */

const OnlineClassLanding: React.FC<{ config: OnlineLandingConfig }> = ({ config }) => {
  const [isDemoOpen, setIsDemoOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Page title + meta description for SEO / ads.
  useEffect(() => {
    const prevTitle = document.title;
    document.title = config.pageTitle;
    let meta = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
    const created = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    const prevDesc = meta.content;
    meta.content = config.metaDescription;
    return () => {
      document.title = prevTitle;
      if (created) meta?.remove();
      else if (meta) meta.content = prevDesc;
    };
  }, [config.pageTitle, config.metaDescription]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const whatsappHref = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(config.whatsappMessage)}`;

  const handleDemoBooking = async (bookingData: DemoBookingData) => {
    try {
      await createDemoBooking(bookingData);
    } catch (error) {
      console.error('Demo booking error:', error);
      throw error;
    }
  };

  const openDemo = () => setIsDemoOpen(true);

  const ctaButtons = (
    <div className="flex flex-col sm:flex-row gap-3 justify-center">
      <button
        type="button"
        onClick={openDemo}
        className="inline-flex items-center justify-center gap-2 bg-gradient-to-r from-orange-400 to-pink-500 text-white px-6 py-3.5 rounded-xl font-semibold shadow-lg hover:shadow-xl hover:brightness-105 transition"
      >
        <Calendar className="w-5 h-5" />
        Book a free 30-min demo
      </button>
      <a
        href={whatsappHref}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center justify-center gap-2 bg-[#25D366] text-white px-6 py-3.5 rounded-xl font-semibold shadow-lg hover:shadow-xl hover:brightness-105 transition"
      >
        <WhatsAppGlyph className="w-5 h-5" />
        WhatsApp us
      </a>
    </div>
  );

  const badges = [
    { icon: <Video className="w-4 h-4" />, text: 'Live interactive classes' },
    { icon: <Globe className="w-4 h-4" />, text: 'Students worldwide' },
    { icon: <TrendingUp className="w-4 h-4" />, text: 'Beginner to advanced' },
    { icon: <Clock className="w-4 h-4" />, text: 'Flexible timings' },
  ];

  const why = BASE_WHY;

  const teachers = [
    ...TEACHERS.founder,
    ...config.courses.flatMap((c) => TEACHERS[c]),
  ];

  return (
    <div className="min-h-screen bg-white dark:bg-gray-900 transition-colors duration-300">
      {/* ---------------- Hero ---------------- */}
      <section className="relative overflow-hidden bg-gradient-to-br from-indigo-900 via-purple-900 to-pink-900 text-white">
        <img
          src={config.heroImage}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-25"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-indigo-950/40 via-purple-950/50 to-indigo-950/80" />
        <div className="relative z-10 container mx-auto px-4 sm:px-6 py-12 sm:py-16 md:py-24">
          <motion.div
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7 }}
            className="max-w-3xl mx-auto text-center"
          >
            <span className="inline-flex items-center gap-2 bg-white/10 border border-white/20 backdrop-blur px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium text-yellow-200 mb-5">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              {config.eyebrow}
            </span>
            <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-bold leading-tight mb-4 sm:mb-5">
              {config.headline}
            </h1>
            <p className="text-base sm:text-lg md:text-xl text-gray-200 max-w-2xl mx-auto mb-6 sm:mb-8">
              {config.intro}
            </p>
            <ul className="grid grid-cols-2 sm:flex sm:flex-wrap sm:justify-center gap-2 sm:gap-3 mb-8 text-left">
              {badges.map((b) => (
                <li key={b.text} className="flex items-center gap-2 bg-white/10 border border-white/15 rounded-full px-3 py-2 text-xs sm:text-sm">
                  <span className="text-yellow-300 flex-shrink-0">{b.icon}</span>
                  <span>{b.text}</span>
                </li>
              ))}
            </ul>
            {ctaButtons}
            <p className="mt-4 text-xs sm:text-sm text-gray-300">Free 30-minute online demo · No obligation</p>
          </motion.div>
        </div>
      </section>

      {/* ---------------- Why Nadanaloga ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6">
        <div className="container mx-auto">
          <SectionHeading
            kicker="Why Nadanaloga"
            title={<>Learn from a <Gradient>trusted Chennai academy</Gradient></>}
            sub="Nadanaloga Fine Arts Academy has taught classical arts since 2008. Our online classes follow the same syllabus and the same teachers as our Chennai classrooms."
          />
          {(config.whyExtra || []).map((w) => (
            <div key={w.title} className="mb-4 sm:mb-6 rounded-2xl p-4 sm:p-6 bg-gradient-to-r from-orange-400 to-pink-500 text-white flex gap-4 items-start sm:items-center shadow-lg">
              <div className="w-11 h-11 flex-shrink-0 rounded-xl bg-white/20 flex items-center justify-center">
                <Sparkles className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-base sm:text-lg mb-0.5">{w.title}</h3>
                <p className="text-sm sm:text-base text-white/90 leading-relaxed">{w.text}</p>
              </div>
            </div>
          ))}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {why.map((w) => (
              <div key={w.title} className="flex gap-4 sm:block rounded-2xl p-4 sm:p-6 bg-gradient-to-br from-indigo-50 to-pink-50 dark:from-gray-800 dark:to-gray-800/60 border border-indigo-100 dark:border-gray-700">
                <div className="w-11 h-11 flex-shrink-0 rounded-xl bg-gradient-to-r from-indigo-500 to-pink-500 text-white flex items-center justify-center sm:mb-3">
                  {w.icon}
                </div>
                <div>
                  <h3 className="font-bold text-base sm:text-lg text-gray-900 dark:text-white mb-1">{w.title}</h3>
                  <p className="text-sm sm:text-base text-gray-600 dark:text-gray-300 leading-relaxed">{w.text}</p>
                </div>
              </div>
            ))}
          </div>

          {config.places && (
            <div className="mt-10 rounded-2xl border border-dashed border-pink-300 dark:border-pink-800 p-5 sm:p-6 text-center">
              <p className="font-semibold text-gray-900 dark:text-white mb-3">{config.places.title}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {config.places.items.map((p) => (
                  <span key={p} className="px-3 py-1.5 rounded-full bg-pink-50 dark:bg-gray-800 text-pink-700 dark:text-pink-300 text-sm font-medium">{p}</span>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ---------------- What you will learn ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6 bg-gradient-to-br from-gray-50 to-indigo-50 dark:from-gray-900 dark:to-gray-800">
        <div className="container mx-auto">
          <SectionHeading
            kicker="Syllabus"
            title={<>What you will <Gradient>learn</Gradient></>}
            sub="Step by step, from the very first lesson to advanced repertoire. Your teacher sets the pace for your level."
          />
          <div className={`grid gap-6 ${config.courses.length > 1 ? 'lg:grid-cols-2' : 'max-w-4xl mx-auto'}`}>
            {config.courses.map((key) => {
              const s = SYLLABUS[key];
              return (
                <div key={key} className="rounded-2xl bg-white dark:bg-gray-800 shadow-lg p-5 sm:p-7">
                  <div className="flex items-center gap-3 mb-5">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-r from-orange-400 to-pink-500 text-white flex items-center justify-center">{s.icon}</div>
                    <h3 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">{s.title}</h3>
                  </div>
                  <ul className={`grid gap-4 ${config.courses.length > 1 ? '' : 'sm:grid-cols-2'}`}>
                    {s.items.map((it) => (
                      <li key={it.name} className="flex gap-3">
                        <CheckCircle2 className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="font-semibold text-gray-900 dark:text-white">{it.name}</p>
                          <p className="text-sm text-gray-600 dark:text-gray-300">{it.text}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Link to={s.detailPath} className="inline-block mt-5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                    Full {s.title} course details →
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ---------------- How online classes work ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6">
        <div className="container mx-auto">
          <SectionHeading
            kicker="How it works"
            title={<>How our <Gradient>online classes</Gradient> work</>}
          />
          <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative rounded-2xl p-5 sm:p-6 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-sm">
                <span className="absolute top-4 right-5 text-4xl font-black text-indigo-100 dark:text-gray-700 select-none">{i + 1}</span>
                <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center mb-3">{s.icon}</div>
                <h3 className="font-bold text-lg text-gray-900 dark:text-white mb-1">{s.title}</h3>
                <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed">{s.text}</p>
              </li>
            ))}
          </ol>
          <div className="mt-8 rounded-2xl bg-indigo-50 dark:bg-gray-800 p-5 sm:p-6 flex flex-col sm:flex-row gap-4 sm:items-center">
            <div className="w-12 h-12 rounded-xl bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 flex items-center justify-center flex-shrink-0">
              <Laptop className="w-6 h-6" />
            </div>
            <div className="text-sm sm:text-base text-gray-700 dark:text-gray-300">
              <p className="font-semibold text-gray-900 dark:text-white mb-1">What you need</p>
              Classes run on <strong>Zoom or Google Meet</strong>. All you need is a phone, tablet or laptop with a stable internet connection
              {config.courses.includes('bharatanatyam') ? ', and a little free floor space to dance' : ''}
              {config.courses.includes('vocal') ? (config.courses.includes('bharatanatyam') ? ' (vocal students just need a quiet corner)' : ', and a quiet corner to sing') : ''}.
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Teachers ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6 bg-gradient-to-br from-gray-50 to-pink-50 dark:from-gray-900 dark:to-gray-800">
        <div className="container mx-auto">
          <SectionHeading
            kicker="Our teachers"
            title={<>Meet your <Gradient>teachers</Gradient></>}
            sub="Experienced faculty from our Chennai academy teach every online class live."
          />
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6 max-w-6xl mx-auto">
            {teachers.map((t) => (
              <div key={t.name} className="rounded-2xl bg-white dark:bg-gray-800 shadow-md overflow-hidden">
                <div className="aspect-[4/5] bg-gray-100 dark:bg-gray-700">
                  <img
                    src={`/NadanalogaTeachers/${t.image}`}
                    alt={`${t.name}, ${t.role} at Nadanaloga`}
                    loading="lazy"
                    className="w-full h-full object-cover object-top"
                  />
                </div>
                <div className="p-3 sm:p-4">
                  <p className="font-bold text-sm sm:text-base text-gray-900 dark:text-white leading-snug">{t.name}</p>
                  <p className="text-xs sm:text-sm text-pink-600 dark:text-pink-400">{t.role}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.years}+ years experience</p>
                </div>
              </div>
            ))}
          </div>
          <div className="text-center mt-6">
            <Link to="/team" className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">See our full team →</Link>
          </div>
        </div>
      </section>

      {/* ---------------- Student performances ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6">
        <div className="container mx-auto">
          <SectionHeading
            kicker="On stage"
            title={<>Student <Gradient>performances</Gradient></>}
            sub="Moments from Nadanaloga stage performances and annual events."
          />
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 sm:gap-4">
            {PERFORMANCE_PHOTOS.map((p) => (
              <div key={p.src} className="aspect-square rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800">
                <img src={p.src} alt={p.alt} loading="lazy" className="w-full h-full object-cover hover:scale-105 transition-transform duration-500" />
              </div>
            ))}
          </div>
          <div className="text-center mt-6">
            <Link to="/gallery" className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">View the gallery →</Link>
          </div>
        </div>
      </section>

      {/* ---------------- Timings ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6 bg-gradient-to-br from-gray-50 to-indigo-50 dark:from-gray-900 dark:to-gray-800">
        <div className={`container mx-auto ${config.timezones.length > 1 ? 'max-w-4xl' : 'max-w-xl'}`}>
          <SectionHeading
            kicker="Timings"
            title={<>Class timings {config.timezones.length > 1 ? <Gradient>across time zones</Gradient> : <Gradient>that suit you</Gradient>}</>}
            sub="Sample slots only: we fix timings with you after the demo."
          />
          <div className="overflow-x-auto rounded-2xl shadow-lg bg-white dark:bg-gray-800">
            <table className="w-full text-sm sm:text-base">
              <thead>
                <tr className="bg-gradient-to-r from-indigo-600 to-pink-600 text-white">
                  {config.timezones.length === 1 && (
                    <th className="px-3 sm:px-5 py-3 text-left font-semibold text-xs sm:text-base">Batch</th>
                  )}
                  {config.timezones.map((tz) => (
                    <th key={tz} className="px-2 sm:px-5 py-3 text-left font-semibold text-xs sm:text-base leading-tight">
                      <span className="whitespace-nowrap">{TZ[tz].label}</span>
                      <span className="block sm:inline sm:ml-1 font-normal opacity-80 text-[10px] sm:text-xs">({TZ[tz].sub})</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SAMPLE_IST_SLOTS.map((slot, i) => (
                  <tr key={slot} className={i % 2 ? 'bg-gray-50 dark:bg-gray-800/60' : ''}>
                    {config.timezones.length === 1 && (
                      <td className="px-3 sm:px-5 py-3 text-xs sm:text-base text-gray-700 dark:text-gray-300">{SLOT_LABEL(slot)}</td>
                    )}
                    {config.timezones.map((tz, j) => {
                      const { text, dayShift } = formatClock(slot + TZ[tz].offsetFromIst);
                      return (
                        <td key={tz} className={`px-2 sm:px-5 py-3 text-xs sm:text-base ${j === 0 ? 'font-semibold text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-300'}`}>
                          <span className="whitespace-nowrap">{text}</span>
                          {dayShift !== 0 && (
                            <span className="block sm:inline sm:ml-1 text-[10px] sm:text-xs text-gray-400 whitespace-nowrap">{dayShift < 0 ? '(prev. day)' : '(next day)'}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs sm:text-sm text-gray-500 dark:text-gray-400 text-center">
            {config.timingsNote ||
              'Sample slots, we fix timings with you. US and UK times shown in winter time; during summer time (daylight saving) the local time is one hour later. Weekend batches are also available.'}
          </p>
        </div>
      </section>

      {/* ---------------- Fees ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6">
        <div className="container mx-auto max-w-4xl">
          <div className="rounded-3xl bg-gradient-to-br from-indigo-600 via-purple-600 to-pink-600 text-white p-6 sm:p-10 shadow-xl flex flex-col md:flex-row gap-6 md:items-center">
            <div className="w-14 h-14 rounded-2xl bg-white/15 flex items-center justify-center flex-shrink-0">
              <Wallet className="w-7 h-7" />
            </div>
            <div className="flex-1">
              <p className="text-xs uppercase tracking-widest text-yellow-200 font-semibold mb-1">Fees</p>
              <h2 className="text-2xl sm:text-3xl font-bold mb-2">Ask us for fees</h2>
              <p className="text-sm sm:text-base text-indigo-100">{config.feesText}</p>
            </div>
            <div className="flex flex-col gap-2 md:w-56">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 bg-white text-indigo-700 px-5 py-3 rounded-xl font-semibold hover:bg-indigo-50 transition"
              >
                <MessageCircle className="w-5 h-5" />
                Ask on WhatsApp
              </a>
              <a
                href={`mailto:${ENQUIRY_EMAIL}?subject=${encodeURIComponent('Online class fees enquiry')}`}
                className="inline-flex items-center justify-center gap-2 border border-white/60 text-white px-5 py-3 rounded-xl font-semibold hover:bg-white/10 transition text-sm break-all"
              >
                <Mail className="w-5 h-5 flex-shrink-0" />
                Email us
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- FAQ ---------------- */}
      <section className="py-14 sm:py-20 px-4 sm:px-6 bg-gradient-to-br from-gray-50 to-pink-50 dark:from-gray-900 dark:to-gray-800">
        <div className="container mx-auto max-w-3xl">
          <SectionHeading kicker="FAQ" title={<>Frequently asked <Gradient>questions</Gradient></>} />
          <div className="space-y-3">
            {config.faqs.map((f, i) => (
              <FAQItemRow key={f.q} item={f} open={openFaq === i} onToggle={() => setOpenFaq(openFaq === i ? null : i)} />
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Final CTA ---------------- */}
      <section className="relative overflow-hidden bg-gradient-to-br from-indigo-900 via-purple-900 to-pink-900 text-white py-14 sm:py-20 px-4 sm:px-6">
        <div className="relative z-10 container mx-auto max-w-3xl text-center">
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-bold mb-3">{config.finalHeadline}</h2>
          <p className="text-gray-200 mb-8 text-sm sm:text-base">
            Book a free 30-minute online demo class, meet your teacher, and start learning live from home.
          </p>
          {ctaButtons}
          <p className="mt-6 text-sm text-gray-300">
            Or email us at{' '}
            <a href={`mailto:${ENQUIRY_EMAIL}`} className="underline text-white">{ENQUIRY_EMAIL}</a>
          </p>
        </div>
      </section>

      <DemoBookingModal isOpen={isDemoOpen} onClose={() => setIsDemoOpen(false)} onSubmit={handleDemoBooking} />
    </div>
  );
};

export default OnlineClassLanding;
