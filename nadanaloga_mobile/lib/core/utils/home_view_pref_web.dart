import 'package:web/web.dart' as web;

/// The home switcher's last choice (All / a child / Teaching), per browser.
const _key = 'nadanaloga.home_view';

Future<String?> readHomeView() async => web.window.localStorage.getItem(_key);

Future<void> writeHomeView(String value) async =>
    web.window.localStorage.setItem(_key, value);
