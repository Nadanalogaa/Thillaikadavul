import 'dart:async';
import 'dart:js_interop';

import 'package:web/web.dart' as web;

/// iPhone home-screen web app: links to other sites open in a pop-up browser
/// sheet that parents must close to come back. An app link (instagram://…)
/// opens the Instagram app itself instead, and switching back returns to the
/// same screen here. If the app does not open (not installed), fall back to
/// the web address after a moment.
bool get isIosWeb {
  final ua = web.window.navigator.userAgent;
  return RegExp(r'iPhone|iPad|iPod').hasMatch(ua) ||
      (ua.contains('Macintosh') && web.window.navigator.maxTouchPoints > 1);
}

Future<bool> openAppLinkWithFallback(String appUrl, String webUrl) async {
  var left = false;
  void mark(web.Event _) => left = true;
  void onVisibility(web.Event e) {
    if (web.document.visibilityState == 'hidden') left = true;
  }

  final blur = mark.toJS;
  final hide = mark.toJS;
  final vis = onVisibility.toJS;
  web.window.addEventListener('blur', blur);
  web.window.addEventListener('pagehide', hide);
  web.document.addEventListener('visibilitychange', vis);
  try {
    web.window.location.href = appUrl;
    // iOS may first ask "Open in Instagram?"; that dialog takes focus (blur),
    // so a slow tap does not trigger the fallback as well.
    await Future<void>.delayed(const Duration(milliseconds: 2500));
  } finally {
    web.window.removeEventListener('blur', blur);
    web.window.removeEventListener('pagehide', hide);
    web.document.removeEventListener('visibilitychange', vis);
  }
  if (!left) web.window.open(webUrl, '_blank');
  return true;
}
