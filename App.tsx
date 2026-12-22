import React, { useState, useEffect } from 'react';
import { FeedbackHost } from './components/common/feedback';
import { Routes, Route, useNavigate, Navigate, NavLink, useParams, Outlet, useLocation } from 'react-router-dom';
import { ThemeProvider } from './contexts/ThemeContext';
import Header from './components/Header';
import MobileAppBanner from './components/MobileAppBanner';
import AnimatedFooter from './components/modern/AnimatedFooter';
import HomePage from './pages/HomePage';
import AboutPage from './pages/AboutPage';
import TeamPage from './pages/TeamPage';
import GalleryPage from './pages/GalleryPage';
import FAQPage from './pages/FAQPage';
import ContactPage from './pages/ContactPage';
import CoursesPage from './pages/CoursesPage';
import Modal from './components/Modal';
import LoginForm from './components/LoginForm';
import ForgotPasswordModal from './components/ForgotPasswordModal';
import SetPasswordModal from './components/SetPasswordModal';
import RegisterPage from './pages/RegisterPage';
import RegisterFamilyPage from './pages/RegisterFamilyPage';
import LeavePage from './pages/student/LeavePage';
import TeacherLeavePage from './pages/teacher/TeacherLeavePage';
import LeaveRequestsPage from './pages/admin/LeaveRequestsPage';
import InstagramReelsPage from './pages/admin/InstagramReelsPage';
import LoginsPage from './pages/admin/LoginsPage';
import SignupsPage from './pages/admin/SignupsPage';
import CompensationPage from './pages/admin/CompensationPage';
import HolidaysPage from './pages/admin/HolidaysPage';
import TimetablePage from './pages/admin/TimetablePage';
import AuditLogPage from './pages/admin/AuditLogPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import AdminCoursesPage from './pages/admin/CoursesPage';
import ExpensesPage from './pages/admin/ExpensesPage';
import AccountsPage from './pages/admin/AccountsPage';
import StaffAdminsPage from './pages/admin/StaffAdminsPage';
import BannersPage from './pages/admin/BannersPage';
import AdminLoginPage from './pages/AdminLoginPage';
import StudentDashboardPage from './pages/StudentDashboardPage';
import TeacherDashboardPage from './pages/TeacherDashboardPage';
import ParentDashboard from './pages/parent/ParentDashboard';
import ParentStudentView from './pages/parent/ParentStudentView';
import StudentListPage from './pages/admin/StudentListPage';
import TeacherListPage from './pages/admin/TeacherListPage';
import BatchesPage from './pages/admin/BatchesPage';
import FeeManagementPage from './pages/admin/FeeManagementPage';
import GradeManagementPage from './pages/admin/GradeManagementPage';
import DiscountManagementPage from './pages/admin/DiscountManagementPage';
import ReportsPage from './pages/admin/ReportsPage';
import type { User } from './types';
import { UserRole } from './types';
import { getCurrentUser, logout } from './api';
import WhatsAppButton from './components/WhatsAppButton';
import StudentProfileViewPage from './pages/admin/StudentProfileViewPage';
import TrashPage from './pages/admin/TrashPage';
import AddFamilyStudentPage from './pages/AddFamilyStudentPage';
import PrivateClassPage from './pages/PrivateClassPage';
import PerformanceWorkshopsPage from './pages/PerformanceWorkshopsPage';
import ClassSchedulesPage from './pages/ClassSchedulesPage';
import StudentPortalInfoPage from './pages/StudentPortalInfoPage';
import RegistrationInfoPage from './pages/RegistrationInfoPage';
import BlogPage from './pages/BlogPage';
import CareersPage from './pages/CareersPage';
import PrivacyPolicyPage from './pages/PrivacyPolicyPage';
import TermsOfServicePage from './pages/TermsOfServicePage';
import RefundPolicyPage from './pages/RefundPolicyPage';
import DeleteAccountPage from './pages/DeleteAccountPage';

// Course Pages
import BharatanatyamPage from './pages/courses/BharatanatyamPage';
import ClassicalVocalPage from './pages/courses/ClassicalVocalPage';
import DrawingPage from './pages/courses/DrawingPage';
import AbacusPage from './pages/courses/AbacusPage';
import PhonicsPage from './pages/courses/PhonicsPage';
import InstrumentPage from './pages/courses/InstrumentPage';
import AdultsPage from './pages/courses/AdultsPage';
import WesternPage from './pages/courses/WesternPage';
import OnlineBharatanatyamPage from './pages/online/OnlineBharatanatyamPage';
import OnlineCarnaticVocalPage from './pages/online/OnlineCarnaticVocalPage';
import OnlineClassesIndiaPage from './pages/online/OnlineClassesIndiaPage';
import OnlineClassesNRIPage from './pages/online/OnlineClassesNRIPage';

// New Admin Pages
import EventsManagementPage from './pages/admin/EventsManagementPage';
import GradeExamsManagementPage from './pages/admin/GradeExamsManagementPage';
import BookMaterialsManagementPage from './pages/admin/BookMaterialsManagementPage';
import NoticesManagementPage from './pages/admin/NoticesManagementPage';
import LocationsManagementPage from './pages/admin/LocationsManagementPage';
import DemoBookingsManagementPage from './pages/admin/DemoBookingsManagementPage';
import AttendancePage from './pages/admin/AttendancePage';
import NotificationSettingsPage from './pages/admin/NotificationSettingsPage';
import AppUpdatePage from './pages/admin/AppUpdatePage';

// New Student Pages
import StudentDashboardHomePage from './pages/student/StudentDashboardHomePage';
import FamilyProfilePage from './pages/student/FamilyProfilePage';
import StudentCoursesPage from './pages/student/StudentCoursesPage';
import GradeExamsPage from './pages/student/GradeExamsPage';
import BookMaterialsPage from './pages/student/BookMaterialsPage';
import EventsPage from './pages/student/EventsPage';
import NoticesPage from './pages/student/NoticesPage';
import GuardianProfilePage from './pages/student/GuardianProfilePage';
import PaymentHistoryPage from './pages/student/PaymentHistoryPage';

// New Teacher Pages
import TeacherDashboardHomePage from './pages/teacher/TeacherDashboardHomePage';
import TeacherProfilePage from './pages/teacher/TeacherProfilePage';
import TeacherCoursesPage from './pages/teacher/TeacherCoursesPage';
import TeacherStudentsPage from './pages/teacher/TeacherStudentsPage';
import TeacherBatchesPage from './pages/teacher/TeacherBatchesPage';
import TeacherBookMaterialsPage from './pages/teacher/TeacherBookMaterialsPage';
import TeacherEventsPage from './pages/teacher/TeacherEventsPage';
import TeacherNoticesPage from './pages/teacher/TeacherNoticesPage';
import TeacherPaymentHistoryPage from './pages/teacher/TeacherPaymentHistoryPage';

const TeacherContentPlaceholder = ({ title }: { title: string }) => (
    <div className="p-4 sm:p-6 md:p-8">
        <h1 className="text-3xl font-bold text-dark-text">{title}</h1>
        <div className="mt-8 text-center py-16 bg-white rounded-lg shadow-md">
            <h3 className="text-xl font-semibold text-gray-700">Coming Soon!</h3>
            <p className="text-gray-500 mt-2">This feature is under development.</p>
        </div>
    </div>
);


function App() {
  const [isLoginModalOpen, setLoginModalOpen] = useState(false);
  const [isForgotOpen, setForgotOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loginEmail, setLoginEmail] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const fetchUserSession = async () => {
      setIsLoading(true);
      const user = await getCurrentUser();
      setCurrentUser(user);
      setIsLoading(false);
    };
    fetchUserSession();
  }, []);

  // The website and the app at /app share one sign-in cookie in a browser.
  // Signing in to the app (or another tab) as someone else replaces this
  // page's sign-in on the server, while the page still shows the old user, so
  // every request then fails ("Forbidden"). Check on load and whenever the tab
  // comes back, and ask for a fresh sign-in instead of showing broken pages.
  const [sessionNotice, setSessionNotice] = useState('');
  useEffect(() => {
    if (!currentUser) return;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const r = await fetch('/api/session', { credentials: 'include' });
        if (stopped || r.status >= 500) return;
        const who = r.ok ? await r.json().catch(() => null) : null;
        if (who && String(who.id) === String(currentUser.id)) return;
        await logout();
        setCurrentUser(null);
        setSessionNotice(who
          ? `You were signed out here because ${who.name || 'another account'} signed in on this browser (for example in the Nadanaloga app). Please sign in again.`
          : 'Your sign-in has ended. Please sign in again.');
        setLoginModalOpen(true);
        navigate('/');
      } catch { /* offline: try again later */ }
    };
    check();
    const onShow = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', check);
    return () => { stopped = true; document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', check); };
  }, [currentUser?.id]);

  // Scroll to top when route changes
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const handleLoginSuccess = (user: User) => {
    setCurrentUser(user);
    setSessionNotice('');
    setLoginModalOpen(false);
    setLoginEmail('');
    if (user.role === UserRole.Admin) {
      navigate('/admin/dashboard');
    } else if (user.role === UserRole.Teacher) {
      // A teacher who is also a parent/student lands on the household home
      // (her children + this month's bill); a pure teacher goes to teaching.
      const hasStudents = (user.profiles ?? []).some(p => p.role === 'Student');
      navigate(hasStudents ? '/dashboard/student' : '/dashboard/teacher');
    } else {
      // Students and parents: the household home (every member + the bill card).
      navigate('/dashboard/student');
    }
  };
  
  const openLoginModal = (email: string = '') => {
    setLoginEmail(email);
    setLoginModalOpen(true);
    navigate('/');
  };

  const handleForgotPassword = () => {
    setForgotOpen(true);
  };

  const handleLogout = async () => {
    await logout();
    setCurrentUser(null);
    navigate('/'); // Redirect to home on logout
  };
  
  const AdminProtectedRoute = ({ children }: { children: React.ReactElement }) => {
    if (isLoading) {
      return (
        <div className="flex justify-center items-center min-h-screen bg-brand-light/20">
          <div className="text-brand-primary font-semibold">Loading...</div>
        </div>
      );
    }
    
    if (!currentUser) {
      return <Navigate to="/admin/login" replace />;
    }
    
    if (currentUser.role !== UserRole.Admin) {
      return <Navigate to="/" replace />;
    }
    
    return children;
  };

  const UserProtectedRoute = ({ children, allowedRoles }: { children: React.ReactElement, allowedRoles: UserRole[] }) => {
    if (isLoading) {
      return (
        <div className="flex justify-center items-center min-h-screen bg-brand-light/20">
          <div className="text-brand-primary font-semibold">Loading...</div>
        </div>
      );
    }

    if (!currentUser) {
        return <Navigate to="/" replace />;
    }

    if (!allowedRoles.includes(currentUser.role)) {
        return <Navigate to="/" replace />;
    }

    return children;
  };


  if (isLoading) {
    return (
      <div className="flex justify-center items-center min-h-screen bg-brand-light/20">
        <div className="text-brand-primary font-semibold">Loading...</div>
      </div>
    );
  }

  const closeLoginModal = () => {
    setLoginModalOpen(false);
    setLoginEmail('');
  };
  
  const AdminStudentViewWrapper = () => {
    const { studentId } = useParams<{ studentId: string }>();
    if (!studentId) {
        return <Navigate to="/admin/students" replace />;
    }
    return <StudentProfileViewPage studentId={studentId} />;
  };

  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <ThemeProvider>
      <FeedbackHost />
      <div className="flex flex-col min-h-screen bg-brand-light/20 dark:bg-gray-900">
        {!isAdminRoute && <MobileAppBanner />}
        {!isAdminRoute && (
          <Header
            currentUser={currentUser}
            onLogout={handleLogout}
            onLoginClick={() => setLoginModalOpen(true)}
          />
        )}
        {sessionNotice && (
          <div className="flex items-start justify-between gap-3 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
            <span>{sessionNotice}</span>
            <button type="button" onClick={() => setSessionNotice('')} className="shrink-0 font-medium underline">Dismiss</button>
          </div>
        )}
        <main className="flex-grow">
          <Routes>
            <Route path="/" element={
              <HomePage
                onLoginClick={() => setLoginModalOpen(true)}
                onRegisterClick={() => navigate('/register')}
                onBookDemoClick={() => {
                  // TODO: Implement book demo functionality
                  console.log('Book demo clicked');
                }}
                currentUser={currentUser}
              />
            } />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/courses" element={<CoursesPage />} />
            <Route path="/courses/bharatanatyam" element={<BharatanatyamPage />} />
            <Route path="/courses/classical-vocal" element={<ClassicalVocalPage />} />
            <Route path="/courses/drawing" element={<DrawingPage />} />
            <Route path="/courses/abacus" element={<AbacusPage />} />
            <Route path="/courses/phonics" element={<PhonicsPage />} />
            <Route path="/courses/instrument" element={<InstrumentPage />} />
            <Route path="/courses/adults" element={<AdultsPage />} />
            <Route path="/courses/western" element={<WesternPage />} />
            <Route path="/online-bharatanatyam-classes" element={<OnlineBharatanatyamPage />} />
            <Route path="/online-carnatic-vocal-classes" element={<OnlineCarnaticVocalPage />} />
            <Route path="/online-classes-india" element={<OnlineClassesIndiaPage />} />
            <Route path="/online-classes-for-nri" element={<OnlineClassesNRIPage />} />
            <Route path="/team" element={<TeamPage />} />
            <Route path="/gallery" element={<GalleryPage />} />
            <Route path="/faq" element={<FAQPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/register" element={<RegisterFamilyPage onLoginNeeded={openLoginModal} />} />
            <Route path="/register/teacher" element={<RegisterPage onLoginNeeded={openLoginModal} teacherOnly />} />
            <Route 
              path="/admin/login" 
              element={<AdminLoginPage onLoginSuccess={handleLoginSuccess} />} 
            />
            <Route path="/admin/dashboard" element={<AdminProtectedRoute><AdminDashboardPage /></AdminProtectedRoute>} />
            <Route path="/admin/students" element={<AdminProtectedRoute><StudentListPage /></AdminProtectedRoute>} />
            <Route path="/admin/student/:studentId" element={<AdminProtectedRoute><AdminStudentViewWrapper /></AdminProtectedRoute>} />
            <Route path="/admin/teachers" element={<AdminProtectedRoute><TeacherListPage /></AdminProtectedRoute>} />
            <Route path="/admin/batches" element={<AdminProtectedRoute><BatchesPage /></AdminProtectedRoute>} />
            <Route path="/admin/batches/:batchId" element={<AdminProtectedRoute><BatchesPage /></AdminProtectedRoute>} />
            <Route path="/admin/attendance" element={<AdminProtectedRoute><AttendancePage /></AdminProtectedRoute>} />
            <Route path="/admin/compensation" element={<AdminProtectedRoute><CompensationPage /></AdminProtectedRoute>} />
            <Route path="/admin/holidays" element={<AdminProtectedRoute><HolidaysPage /></AdminProtectedRoute>} />
            <Route path="/admin/leave-requests" element={<AdminProtectedRoute><LeaveRequestsPage /></AdminProtectedRoute>} />
            <Route path="/admin/instagram" element={<AdminProtectedRoute><InstagramReelsPage /></AdminProtectedRoute>} />
            <Route path="/admin/logins" element={<AdminProtectedRoute><LoginsPage /></AdminProtectedRoute>} />
            <Route path="/admin/signups" element={<AdminProtectedRoute><SignupsPage /></AdminProtectedRoute>} />
            <Route path="/admin/timetable" element={<AdminProtectedRoute><TimetablePage /></AdminProtectedRoute>} />
            <Route path="/admin/audit-log" element={<AdminProtectedRoute><AuditLogPage /></AdminProtectedRoute>} />
            <Route path="/admin/notifications" element={<AdminProtectedRoute><NotificationSettingsPage /></AdminProtectedRoute>} />
            <Route path="/admin/app-update" element={<AdminProtectedRoute><AppUpdatePage /></AdminProtectedRoute>} />
            <Route path="/admin/courses" element={<AdminProtectedRoute><AdminCoursesPage /></AdminProtectedRoute>} />
            <Route path="/admin/expenses" element={<AdminProtectedRoute><ExpensesPage /></AdminProtectedRoute>} />
            <Route path="/admin/accounts" element={<AdminProtectedRoute><AccountsPage /></AdminProtectedRoute>} />
            <Route path="/admin/staff-admins" element={<AdminProtectedRoute><StaffAdminsPage /></AdminProtectedRoute>} />
            <Route path="/admin/banners" element={<AdminProtectedRoute><BannersPage /></AdminProtectedRoute>} />
            <Route path="/admin/locations" element={<AdminProtectedRoute><LocationsManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/fees" element={<AdminProtectedRoute><FeeManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/grades" element={<AdminProtectedRoute><GradeManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/discounts" element={<AdminProtectedRoute><DiscountManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/reports" element={<AdminProtectedRoute><ReportsPage /></AdminProtectedRoute>} />
            <Route path="/admin/demo-bookings" element={<AdminProtectedRoute><DemoBookingsManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/events" element={<AdminProtectedRoute><EventsManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/grade-exams" element={<AdminProtectedRoute><GradeExamsManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/book-materials" element={<AdminProtectedRoute><BookMaterialsManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/notices" element={<AdminProtectedRoute><NoticesManagementPage /></AdminProtectedRoute>} />
            <Route path="/admin/trash" element={<AdminProtectedRoute><TrashPage /></AdminProtectedRoute>} />

            {/* Parent Dashboard — also reachable by a teacher who is a parent */}
            <Route
              path="/parent/dashboard"
              element={
                <UserProtectedRoute allowedRoles={[UserRole.Parent, UserRole.Teacher]}>
                  <ParentDashboard user={currentUser!} />
                </UserProtectedRoute>
              }
            />
            <Route
              path="/parent/student/:studentId"
              element={
                <UserProtectedRoute allowedRoles={[UserRole.Parent, UserRole.Teacher]}>
                  <ParentStudentView parentUser={currentUser!} />
                </UserProtectedRoute>
              }
            />

            <Route path="/private-class" element={<PrivateClassPage />} />
            <Route path="/performance-workshops" element={<PerformanceWorkshopsPage />} />
            <Route path="/class-schedules" element={<ClassSchedulesPage />} />
            <Route path="/student-portal-info" element={<StudentPortalInfoPage />} />
            <Route path="/registration-info" element={<RegistrationInfoPage />} />
            <Route path="/blog" element={<BlogPage />} />
            <Route path="/careers" element={<CareersPage />} />
            <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
            <Route path="/terms-of-service" element={<TermsOfServicePage />} />
            <Route path="/refund-policy" element={<RefundPolicyPage />} />
            {/* Google Play requires a public page for account deletion requests. */}
            <Route path="/delete-account" element={<DeleteAccountPage />} />

            <Route 
              path="/dashboard/student" 
              element={
                // The household home: students, parents, and a teacher who is also a parent.
                <UserProtectedRoute allowedRoles={[UserRole.Student, UserRole.Parent, UserRole.Teacher]}>
                  <StudentDashboardPage user={currentUser!} onLogout={handleLogout} onUpdate={setCurrentUser} />
                </UserProtectedRoute>
              }
            >
              <Route index element={<StudentDashboardHomePage />} />
              <Route path="family-profile" element={<FamilyProfilePage />} />
              <Route path="courses" element={<StudentCoursesPage />} />
              <Route path="grade-exams" element={<GradeExamsPage />} />
              <Route path="book-materials" element={<BookMaterialsPage />} />
              <Route path="events" element={<EventsPage />} />
              <Route path="notices" element={<NoticesPage />} />
              <Route path="profile" element={<GuardianProfilePage />} />
              <Route path="payment-history" element={<PaymentHistoryPage />} />
              <Route path="leave" element={<LeavePage />} />
              <Route path="add" element={<AddFamilyStudentPage />} />
            </Route>

            <Route
              path="/dashboard/teacher"
              element={
                <UserProtectedRoute allowedRoles={[UserRole.Teacher]}>
                  <TeacherDashboardPage user={currentUser!} onLogout={handleLogout} onUpdate={setCurrentUser} />
                </UserProtectedRoute>
              }
            >
              <Route index element={<TeacherDashboardHomePage />} />
              <Route path="profile" element={<TeacherProfilePage />} />
              <Route path="courses" element={<TeacherCoursesPage />} />
              <Route path="students" element={<TeacherStudentsPage />} />
              <Route path="batches" element={<TeacherBatchesPage />} />
              <Route path="attendance" element={<AttendancePage teacher />} />
              <Route path="leave" element={<TeacherLeavePage />} />
              <Route path="book-materials" element={<TeacherBookMaterialsPage />} />
              <Route path="events" element={<TeacherEventsPage />} />
              <Route path="notice" element={<TeacherNoticesPage />} />
              <Route path="payment-history" element={<TeacherPaymentHistoryPage />} />
              {/* Household fees (the teacher's children) — same drilldown + pay as students. */}
              <Route path="fees" element={<PaymentHistoryPage />} />
            </Route>

          </Routes>
        </main>
        {!isAdminRoute && <AnimatedFooter />}
        {!isAdminRoute && <WhatsAppButton />}

        <Modal isOpen={isLoginModalOpen} onClose={closeLoginModal}>
          <LoginForm
            onSuccess={handleLoginSuccess}
            initialEmail={loginEmail}
            onForgotPassword={handleForgotPassword}
          />
        </Modal>

        <ForgotPasswordModal isOpen={isForgotOpen} onClose={() => setForgotOpen(false)} initialIdentifier={loginEmail} />

        <SetPasswordModal
          isOpen={!!currentUser?.mustChangePassword}
          onDone={() => {
            const updated = { ...(currentUser as any), mustChangePassword: false };
            setCurrentUser(updated);
            try { localStorage.setItem('currentUser', JSON.stringify(updated)); } catch { /* ignore */ }
          }}
        />
      </div>
    </ThemeProvider>
  );
}

export default App;
