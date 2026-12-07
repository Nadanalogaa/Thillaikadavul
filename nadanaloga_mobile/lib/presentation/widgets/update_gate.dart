import 'package:flutter/foundation.dart' show TargetPlatform, defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:in_app_update/in_app_update.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/theme/app_colors.dart';
import '../../config/theme/app_text_styles.dart';
import '../../core/network/api_client.dart';
import '../../di/injection_container.dart';

/// Tells families when a newer app is on the Play Store.
///
/// The server holds two build numbers. Below the minimum the app is blocked —
/// for a release that fixes something families cannot be left without, such as
/// a payment fault. Below the latest it only shows a dismissible banner.
///
/// "Update" downloads and installs through Google Play without leaving the app
/// (Play's in-app update); the Play Store page is the fallback when Play cannot
/// do that, e.g. the app was not installed from the store.
///
/// The first time the app opens after it was updated — by hand or by Play's
/// auto-update — it says so once, with what is new (assets/whats_new.txt).
///
/// Skipped on the web build: nadanaloga.com/app always serves the current code,
/// so there is nothing for an iPhone user to update.
class UpdateGate extends StatefulWidget {
  final Widget child;
  const UpdateGate({super.key, required this.child});

  /// Bumped when the "new version is ready" notification is tapped, so the
  /// update starts straight away.
  static final ValueNotifier<int> updateRequested = ValueNotifier<int>(0);

  @override
  State<UpdateGate> createState() => _UpdateGateState();
}

class _UpdateGateState extends State<UpdateGate> {
  bool _blocked = false;
  bool _optional = false;
  bool _dismissed = false;
  String _storeUrl = '';
  String _message = '';
  String _versionName = '';

  // Google Play's own view of whether an update is waiting.
  AppUpdateInfo? _play;
  bool _checked = false;
  bool _busy = false;
  bool _downloaded = false;

  // Set when this is the first open after an update.
  String _updatedTo = '';
  List<String> _whatsNew = const [];
  int _myBuild = 0;

  static const _storage = FlutterSecureStorage();
  static const _seenKey = 'whats_new_seen_build';

  bool get _isAndroid => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
  bool get _playHasUpdate =>
      _play?.updateAvailability == UpdateAvailability.updateAvailable;

  @override
  void initState() {
    super.initState();
    if (!kIsWeb) {
      _check();
      _checkJustUpdated();
    }
    UpdateGate.updateRequested.addListener(_onUpdateRequested);
  }

  @override
  void dispose() {
    UpdateGate.updateRequested.removeListener(_onUpdateRequested);
    super.dispose();
  }

  Future<void> _onUpdateRequested() async {
    if (kIsWeb) return;
    // A cold start from the notification: wait for the first check to finish.
    for (var i = 0; i < 40 && !_checked; i++) {
      await Future.delayed(const Duration(milliseconds: 250));
    }
    if (!mounted) return;
    if (_blocked || _optional) _update();
  }

  /// Says "Nadanaloga was updated" once, the first time a new build opens.
  Future<void> _checkJustUpdated() async {
    try {
      final info = await PackageInfo.fromPlatform();
      final mine = int.tryParse(info.buildNumber) ?? 0;
      if (mine == 0) return;
      _myBuild = mine;
      final seen = int.tryParse(await _storage.read(key: _seenKey) ?? '');
      bool updated;
      if (seen != null) {
        updated = seen < mine;
      } else {
        // Nothing remembered yet: either a fresh install, or the first build
        // that keeps this note. The phone knows which — an updated app was
        // installed earlier than it was last changed.
        final installed = info.installTime, changed = info.updateTime;
        updated = installed != null &&
            changed != null &&
            changed.difference(installed).inMinutes >= 2;
      }
      if (!updated) {
        if (seen != mine) await _storage.write(key: _seenKey, value: '$mine');
        return;
      }
      final text = await rootBundle.loadString('assets/whats_new.txt');
      final lines = text
          .split('\n')
          .map((l) => l.trim())
          .where((l) => l.isNotEmpty && !l.startsWith('#'))
          .toList();
      if (!mounted) return;
      setState(() {
        _updatedTo = info.version;
        _whatsNew = lines;
      });
    } catch (_) {
      // Never let this note get in the way of the app.
    }
  }

  void _closeWhatsNew() {
    setState(() => _updatedTo = '');
    _storage.write(key: _seenKey, value: '$_myBuild').catchError((_) {});
  }

  Future<void> _check() async {
    try {
      final info = await PackageInfo.fromPlatform();
      final mine = int.tryParse(info.buildNumber) ?? 0;
      if (mine == 0) return;

      final r = await sl<ApiClient>().getAppVersion();
      final code = r.statusCode ?? 0;
      if (code < 200 || code >= 300 || r.data is! Map) return;
      final d = Map<String, dynamic>.from(r.data as Map);

      final minimum = int.tryParse('${d['minimum_build'] ?? 0}') ?? 0;
      final latest = int.tryParse('${d['latest_build'] ?? 0}') ?? 0;
      // Google Play knows first when a new version is out, so it is asked on
      // every start; the academy does not have to announce a release by hand.
      AppUpdateInfo? play;
      if (_isAndroid) {
        try {
          play = await InAppUpdate.checkForUpdate();
        } catch (_) {
          // Not installed from Play, or Play is unavailable: the store link
          // still works.
        }
      }
      if (!mounted) return;
      setState(() {
        _play = play;
        _downloaded = play?.installStatus == InstallStatus.downloaded;
        _blocked = minimum > 0 && mine < minimum;
        _optional = !_blocked &&
            ((latest > 0 && mine < latest) ||
                play?.updateAvailability == UpdateAvailability.updateAvailable ||
                _downloaded);
        _storeUrl = '${d['store_url'] ?? ''}';
        _message = '${d['message'] ?? ''}';
        _versionName = '${d['version_name'] ?? ''}';
      });
    } catch (_) {
      // A version check must never stop someone using the app.
    } finally {
      _checked = true;
    }
  }

  /// Update inside the app through Google Play; the Play Store page if not.
  Future<void> _update() async {
    if (_busy) return;
    if (_isAndroid && (_playHasUpdate || _downloaded)) {
      setState(() => _busy = true);
      try {
        if (_downloaded) {
          await InAppUpdate.completeFlexibleUpdate();
          return;
        }
        final play = _play!;
        if (_blocked && play.immediateUpdateAllowed) {
          // Full-screen Play update; the app restarts itself when done.
          final r = await InAppUpdate.performImmediateUpdate();
          if (r != AppUpdateResult.inAppUpdateFailed) return;
        } else if (play.flexibleUpdateAllowed) {
          // Downloads while the family carries on, then restarts the app.
          final r = await InAppUpdate.startFlexibleUpdate();
          if (r == AppUpdateResult.success) {
            if (mounted) setState(() => _downloaded = true);
            await InAppUpdate.completeFlexibleUpdate();
            return;
          }
          if (r == AppUpdateResult.userDeniedUpdate) return;
        } else if (play.immediateUpdateAllowed) {
          final r = await InAppUpdate.performImmediateUpdate();
          if (r != AppUpdateResult.inAppUpdateFailed) return;
        }
      } catch (_) {
        // Fall through to the store page.
      } finally {
        if (mounted) setState(() => _busy = false);
      }
    }
    await _openStore();
  }

  Future<void> _openStore() async {
    if (_storeUrl.isEmpty) return;
    final uri = Uri.tryParse(_storeUrl);
    if (uri == null) return;
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  String get _headline => _versionName.isEmpty
      ? 'A new version of the app is available'
      : 'Version $_versionName is available';

  @override
  Widget build(BuildContext context) {
    if (_blocked) return _blockingScreen();
    if (_updatedTo.isNotEmpty) {
      return Stack(children: [
        Positioned.fill(child: _withBanner(context)),
        Positioned.fill(child: _whatsNewOverlay(context)),
      ]);
    }
    return _withBanner(context);
  }

  Widget _withBanner(BuildContext context) {
    if (!_optional || _dismissed) return widget.child;
    // This sits above the Navigator, where nothing paints a background, so the
    // tint is blended onto the scaffold colour rather than left translucent —
    // a semi-transparent colour here shows as black.
    final surface = Theme.of(context).scaffoldBackgroundColor;
    return Column(
      children: [
        Material(
          color: Color.alphaBlend(AppColors.primary.withValues(alpha: 0.10), surface),
          child: SafeArea(
            bottom: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 4, 8),
              child: Row(
                children: [
                  const Icon(Icons.system_update, size: 20, color: AppColors.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _downloaded
                          ? 'The update is downloaded. Restart to finish.'
                          : _busy
                              ? 'Downloading the update… you can keep using the app.'
                              : (_message.isEmpty ? _headline : _message),
                      style: AppTextStyles.caption,
                    ),
                  ),
                  if (_busy && !_downloaded)
                    const Padding(
                      padding: EdgeInsets.symmetric(horizontal: 14),
                      child: SizedBox(
                          width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)),
                    )
                  else
                    TextButton(
                        onPressed: _update,
                        child: Text(_downloaded ? 'Restart' : 'Update now')),
                  IconButton(
                    tooltip: 'Later',
                    icon: const Icon(Icons.close, size: 18),
                    onPressed: () => setState(() => _dismissed = true),
                  ),
                ],
              ),
            ),
          ),
        ),
        Expanded(child: widget.child),
      ],
    );
  }

  Widget _blockingScreen() => Scaffold(
        body: SafeArea(
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Icon(Icons.system_update, size: 56, color: AppColors.primary),
                  const SizedBox(height: 16),
                  Text('Please update the app',
                      textAlign: TextAlign.center,
                      style: AppTextStyles.labelLarge.copyWith(fontSize: 20)),
                  const SizedBox(height: 10),
                  Text(
                    _message.isEmpty
                        ? 'This version is out of date. Update from the Play Store to carry on.'
                        : _message,
                    textAlign: TextAlign.center,
                    style: AppTextStyles.bodyMedium,
                  ),
                  const SizedBox(height: 22),
                  FilledButton.icon(
                    onPressed: _busy ? null : _update,
                    icon: const Icon(Icons.system_update),
                    label: Text(_busy ? 'Updating…' : 'Update now'),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                      backgroundColor: AppColors.primary,
                    ),
                  ),
                  if (_storeUrl.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    TextButton(onPressed: _openStore, child: const Text('Open Play Store')),
                  ],
                ],
              ),
            ),
          ),
        ),
      );

  Widget _whatsNewOverlay(BuildContext context) => Material(
        color: Colors.black54,
        child: SafeArea(
          child: Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Material(
                  color: Theme.of(context).colorScheme.surface,
                  borderRadius: BorderRadius.circular(20),
                  clipBehavior: Clip.antiAlias,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(22, 24, 22, 18),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(children: [
                          Container(
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: AppColors.primary.withValues(alpha: 0.12),
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(Icons.celebration_outlined,
                                color: AppColors.primary, size: 24),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('Nadanaloga was updated',
                                    style: AppTextStyles.labelLarge.copyWith(fontSize: 18)),
                                Text('You are now on version $_updatedTo',
                                    style: AppTextStyles.caption),
                              ],
                            ),
                          ),
                        ]),
                        if (_whatsNew.isNotEmpty) ...[
                          const SizedBox(height: 16),
                          const Text("What's new", style: AppTextStyles.labelLarge),
                          const SizedBox(height: 8),
                          Flexible(
                            child: SingleChildScrollView(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  for (final line in _whatsNew)
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: Row(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          const Padding(
                                            padding: EdgeInsets.only(top: 3),
                                            child: Icon(Icons.check_circle,
                                                size: 16, color: AppColors.primary),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                              child: Text(line, style: AppTextStyles.bodyMedium)),
                                        ],
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ],
                        const SizedBox(height: 10),
                        FilledButton(
                          onPressed: _closeWhatsNew,
                          style: FilledButton.styleFrom(
                            minimumSize: const Size.fromHeight(46),
                            backgroundColor: AppColors.primary,
                          ),
                          child: const Text('OK'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}
