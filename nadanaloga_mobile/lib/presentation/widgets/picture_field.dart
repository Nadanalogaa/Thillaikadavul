import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import '../../config/theme/app_colors.dart';
import '../../config/theme/app_text_styles.dart';
import '../../core/network/api_client.dart';
import '../../di/injection_container.dart';
import '../screens/home/banner_strip.dart';
import 'app_message.dart';

/// "Picture (optional)" for an admin form (notice, event). The picture is
/// uploaded as soon as it is chosen; the form keeps only its address.
class PictureField extends StatefulWidget {
  final String? value;
  final ValueChanged<String?> onChanged;
  final String label;
  const PictureField({
    super.key,
    required this.value,
    required this.onChanged,
    this.label = 'Picture (optional)',
  });

  @override
  State<PictureField> createState() => _PictureFieldState();
}

class _PictureFieldState extends State<PictureField> {
  bool _busy = false;

  Future<void> _pick() async {
    try {
      final file = await ImagePicker().pickImage(
          source: ImageSource.gallery, maxWidth: 1600, imageQuality: 85);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      if (bytes.length > 3 * 1024 * 1024) {
        AppMessage.error(context,
            'The picture is larger than 3 MB. Please use a smaller one.');
        return;
      }
      final lower = file.name.toLowerCase();
      final ok = ['.png', '.jpg', '.jpeg', '.webp'].any(lower.endsWith);
      setState(() => _busy = true);
      final r = await sl<ApiClient>()
          .uploadPicture(bytes, ok ? file.name : 'picture.jpg');
      final url = r.data is Map ? (r.data as Map)['url']?.toString() : null;
      if (!mounted) return;
      if (url == null || url.isEmpty) {
        AppMessage.error(context, 'Could not upload the picture.');
      } else {
        widget.onChanged(url);
      }
    } catch (e) {
      if (!mounted) return;
      String msg = 'Could not upload the picture.';
      if (e is DioException && e.response?.data is Map) {
        final m = (e.response!.data as Map)['message'];
        if (m is String && m.trim().isNotEmpty) msg = m;
      }
      AppMessage.error(context, msg);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final has = widget.value != null && widget.value!.isNotEmpty;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(widget.label, style: AppTextStyles.labelLarge),
        const SizedBox(height: 8),
        if (has)
          ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: SizedBox(
              height: 160,
              child: BannerImage(url: widget.value!, fit: BoxFit.cover),
            ),
          ),
        if (has) const SizedBox(height: 8),
        Row(
          children: [
            OutlinedButton.icon(
              onPressed: _busy ? null : _pick,
              icon: _busy
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.image_outlined),
              label: Text(_busy
                  ? 'Uploading…'
                  : has
                      ? 'Change picture'
                      : 'Choose picture'),
            ),
            if (has && !_busy)
              TextButton(
                onPressed: () => widget.onChanged(null),
                child: const Text('Remove',
                    style: TextStyle(color: AppColors.error)),
              ),
          ],
        ),
        Text('Shown with the message and in the phone notification.',
            style: AppTextStyles.caption
                .copyWith(color: AppColors.textSecondary)),
      ],
    );
  }
}

/// A notice's or event's picture inside a list card; tap to see it full size.
class AttachedPicture extends StatelessWidget {
  final String? url;
  final double height;
  const AttachedPicture({super.key, required this.url, this.height = 170});

  @override
  Widget build(BuildContext context) {
    final u = url;
    // Old events kept the picture as raw data in the row; those are skipped.
    if (u == null || u.isEmpty || u.startsWith('data:')) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
      child: GestureDetector(
        onTap: () => showDialog<void>(
          context: context,
          builder: (d) => Dialog(
            insetPadding: const EdgeInsets.all(12),
            clipBehavior: Clip.antiAlias,
            child: Stack(
              children: [
                InteractiveViewer(
                    child: BannerImage(url: u, fit: BoxFit.contain)),
                Positioned(
                  top: 4,
                  right: 4,
                  child: IconButton.filledTonal(
                    icon: const Icon(Icons.close),
                    onPressed: () => Navigator.of(d).pop(),
                  ),
                ),
              ],
            ),
          ),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: SizedBox(
            height: height,
            width: double.infinity,
            child: BannerImage(url: u, fit: BoxFit.cover),
          ),
        ),
      ),
    );
  }
}
