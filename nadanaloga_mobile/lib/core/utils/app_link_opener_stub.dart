/// Native builds: links open the right app on their own (Android app links),
/// so there is nothing special to do.
bool get isIosWeb => false;

Future<bool> openAppLinkWithFallback(String appUrl, String webUrl) async =>
    false;
