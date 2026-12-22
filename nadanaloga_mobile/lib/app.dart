import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import 'config/theme/app_theme.dart';
import 'config/routes/app_router.dart';
import 'core/network/api_client.dart';
import 'core/services/fcm_service.dart';
import 'di/injection_container.dart';
import 'presentation/bloc/auth/auth_bloc.dart';
import 'presentation/bloc/auth/auth_event.dart';
import 'presentation/bloc/auth/auth_state.dart';
import 'presentation/screens/home/banner_strip.dart';
import 'presentation/widgets/update_gate.dart';

class NadanalogaApp extends StatefulWidget {
  const NadanalogaApp({super.key});

  @override
  State<NadanalogaApp> createState() => _NadanalogaAppState();
}

class _NadanalogaAppState extends State<NadanalogaApp> {
  late final AuthBloc _authBloc;
  late final FcmService _fcmService;
  final GlobalKey<ScaffoldMessengerState> _scaffoldMessengerKey =
      GlobalKey<ScaffoldMessengerState>();

  @override
  void initState() {
    super.initState();
    _authBloc = sl<AuthBloc>()..add(AuthCheckSession());
    _fcmService = sl<FcmService>();
    _setupPushNotificationHandlers();
    _handleExpiredSessions();
  }

  /// When the server stops accepting the session, sign out and say so. Without
  /// this the app kept its stored login, every request came back 401, and the
  /// screens simply showed nothing.
  void _handleExpiredSessions() {
    sl<ApiClient>().onSessionExpired = () {
      if (_authBloc.state is! AuthAuthenticated) return;
      _authBloc.add(AuthLogoutRequested());
      _scaffoldMessengerKey.currentState?.showSnackBar(
        const SnackBar(
          content: Text('Your session has ended. Please sign in again.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
    };
  }

  void _setupPushNotificationHandlers() {
    _fcmService.setupMessageHandlers(
      onForegroundMessage: _handleForegroundMessage,
      onMessageOpenedApp: _handleMessageOpenedApp,
    );
  }

  void _handleForegroundMessage(RemoteMessage message) {
    debugPrint('[FCM] Foreground message received: ${message.messageId}');
    final notification = message.notification;
    if (notification != null) {
      // Show in-app notification banner
      _scaffoldMessengerKey.currentState?.showSnackBar(
        SnackBar(
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                notification.title ?? 'Notification',
                style: const TextStyle(fontWeight: FontWeight.bold),
              ),
              if (notification.body != null)
                Text(
                  notification.body!,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
            ],
          ),
          duration: const Duration(seconds: 4),
          behavior: SnackBarBehavior.floating,
          action: SnackBarAction(
            label: message.data['type'] == 'app_update' ? 'Update' : 'View',
            onPressed: () => message.data['type'] == 'app_update'
                ? UpdateGate.updateRequested.value++
                : message.data['type'] == 'banner'
                    ? _openBanner(
                        int.tryParse('${message.data['banner_id']}') ?? 0)
                    : _openFromNotification(notification.title),
          ),
        ),
      );
    }
  }

  void _handleMessageOpenedApp(RemoteMessage message) {
    debugPrint('[FCM] App opened from notification: ${message.messageId}');
    // "A new version is ready": start the update instead of opening a list.
    if (message.data['type'] == 'app_update') {
      UpdateGate.updateRequested.value++;
      return;
    }
    // A banner's notification opens that banner.
    if (message.data['type'] == 'banner') {
      Future.delayed(const Duration(milliseconds: 1500),
          () => _openBanner(int.tryParse('${message.data['banner_id']}') ?? 0));
      return;
    }
    // Give a cold start a moment to sign in and build its first screen.
    Future.delayed(const Duration(milliseconds: 1200), () {
      _openFromNotification(
          message.notification?.title ?? message.data['title']?.toString());
    });
  }

  /// A tapped notification opens the reader's notification list, which goes
  /// straight on to the screen the notification is about.
  void _openFromNotification(String? title) {
    final s = _authBloc.state;
    if (s is! AuthAuthenticated) return;
    final r = s.user.role.trim().toLowerCase();
    final base = r == 'admin'
        ? '/admin/notifications'
        : r == 'teacher'
            ? '/teacher/notifications'
            : '/student/notifications';
    AppRouter.router?.push(base, extra: {'open': title ?? ''});
  }

  /// Shows the banner a notification was about, if this login may still see
  /// it (it can have ended, or been turned off, since the notification).
  Future<void> _openBanner(int id) async {
    if (id <= 0 || _authBloc.state is! AuthAuthenticated) return;
    final banners = await BannerStrip.load(sl<ApiClient>());
    final match = banners.where((b) => b.id == id);
    final context =
        AppRouter.router?.routerDelegate.navigatorKey.currentContext;
    if (match.isEmpty || context == null || !context.mounted) return;
    await showBannerSheet(context, match.first);
  }

  @override
  void dispose() {
    _authBloc.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MultiBlocProvider(
      providers: [
        BlocProvider<AuthBloc>.value(value: _authBloc),
      ],
      child: MaterialApp.router(
        title: 'Nadanaloga',
        debugShowCheckedModeBanner: false,
        theme: AppTheme.lightTheme,
        darkTheme: AppTheme.darkTheme,
        themeMode: ThemeMode.light,
        routerConfig: AppRouter.createRouter(_authBloc),
        scaffoldMessengerKey: _scaffoldMessengerKey,
        // Wraps every screen, so the update notice shows wherever they are.
        builder: (context, child) => UpdateGate(child: child ?? const SizedBox()),
      ),
    );
  }
}
