import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The home switcher's last choice (All / a child / Teaching), on this phone.
const _key = 'home_view';
const _storage = FlutterSecureStorage();

Future<String?> readHomeView() async {
  try {
    return await _storage.read(key: _key);
  } catch (_) {
    return null;
  }
}

Future<void> writeHomeView(String value) async {
  try {
    await _storage.write(key: _key, value: value);
  } catch (_) {
    // Not remembering the choice is harmless.
  }
}
