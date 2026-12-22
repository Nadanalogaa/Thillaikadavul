import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/media_url.dart';
import '../../../data/models/banner_model.dart';
import '../../widgets/app_message.dart';

/// The academy's banners at the top of the home screen. One banner shows as a
/// card; several slide by themselves and can be swiped. Tapping opens the
/// banner with its text and its button.
class BannerStrip extends StatefulWidget {
  final List<AppBanner> banners;
  const BannerStrip({super.key, required this.banners});

  /// The banners this login should see; empty on any failure, so a banner can
  /// never hold up or break the home screen.
  static Future<List<AppBanner>> load(ApiClient api) async {
    try {
      final r = await api.getBanners();
      final code = r.statusCode ?? 0;
      if (code < 200 || code >= 300) return const [];
      return AppBanner.listFrom(r.data);
    } catch (_) {
      return const [];
    }
  }

  @override
  State<BannerStrip> createState() => _BannerStripState();
}

class _BannerStripState extends State<BannerStrip> {
  final _pages = PageController();
  Timer? _timer;
  int _page = 0;

  @override
  void initState() {
    super.initState();
    _startTimer();
  }

  @override
  void didUpdateWidget(BannerStrip old) {
    super.didUpdateWidget(old);
    if (old.banners.length != widget.banners.length) {
      _page = 0;
      _startTimer();
    }
  }

  void _startTimer() {
    _timer?.cancel();
    if (widget.banners.length < 2) return;
    _timer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!mounted || !_pages.hasClients) return;
      final next = (_page + 1) % widget.banners.length;
      _pages.animateToPage(next,
          duration: const Duration(milliseconds: 450), curve: Curves.easeInOut);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final banners = widget.banners;
    if (banners.isEmpty) return const SizedBox.shrink();
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        AspectRatio(
          aspectRatio: 2,
          child: PageView.builder(
            controller: _pages,
            itemCount: banners.length,
            onPageChanged: (i) => setState(() => _page = i),
            itemBuilder: (context, i) => _BannerCard(
              banner: banners[i],
              onTap: () => showBannerSheet(context, banners[i]),
            ),
          ),
        ),
        if (banners.length > 1) ...[
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              for (var i = 0; i < banners.length; i++)
                AnimatedContainer(
                  duration: const Duration(milliseconds: 250),
                  margin: const EdgeInsets.symmetric(horizontal: 3),
                  height: 6,
                  width: i == _page ? 18 : 6,
                  decoration: BoxDecoration(
                    color: i == _page
                        ? AppColors.primary
                        : AppColors.primary.withValues(alpha: 0.25),
                    borderRadius: BorderRadius.circular(3),
                  ),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

class _BannerCard extends StatelessWidget {
  final AppBanner banner;
  final VoidCallback onTap;
  const _BannerCard({required this.banner, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 1),
      child: Material(
        color: AppColors.primary.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(16),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Stack(
            fit: StackFit.expand,
            children: [
              BannerImage(url: banner.imageUrl, title: banner.title),
              // The title stays readable over any picture.
              Positioned(
                left: 0,
                right: 0,
                bottom: 0,
                child: Container(
                  padding: const EdgeInsets.fromLTRB(14, 28, 14, 12),
                  decoration: const BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [Colors.transparent, Colors.black87],
                    ),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(
                        child: Text(
                          banner.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: AppTextStyles.labelLarge
                              .copyWith(color: Colors.white, fontSize: 15),
                        ),
                      ),
                      if (banner.hasLink) ...[
                        const SizedBox(width: 10),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 12, vertical: 6),
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(20),
                          ),
                          child: Text(
                            banner.buttonText,
                            style: AppTextStyles.caption.copyWith(
                                color: AppColors.primary,
                                fontWeight: FontWeight.w700),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// A banner's picture, with the title on a tinted panel if it cannot load.
class BannerImage extends StatelessWidget {
  final String url;
  final String title;
  final BoxFit fit;
  const BannerImage(
      {super.key, required this.url, this.title = '', this.fit = BoxFit.cover});

  @override
  Widget build(BuildContext context) {
    final src = absoluteMediaUrl(url);
    final fallback = Container(
      color: AppColors.primary.withValues(alpha: 0.10),
      alignment: Alignment.center,
      child: const Icon(Icons.campaign_outlined,
          size: 40, color: AppColors.primary),
    );
    if (src == null) return fallback;
    return Image.network(
      src,
      fit: fit,
      errorBuilder: (_, __, ___) => fallback,
      loadingBuilder: (context, child, progress) =>
          progress == null ? child : fallback,
    );
  }
}

/// Opens a banner's link in the browser (or the app that handles it).
Future<void> openBannerLink(BuildContext context, AppBanner banner) async {
  final uri = Uri.tryParse(banner.linkUrl.trim());
  var ok = false;
  if (uri != null && uri.hasScheme) {
    try {
      ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      ok = false;
    }
  }
  if (!ok && context.mounted) {
    AppMessage.error(context, 'Could not open the link.');
  }
}

/// The whole banner: picture uncropped, title, text and its button.
Future<void> showBannerSheet(BuildContext context, AppBanner banner) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    backgroundColor: Theme.of(context).colorScheme.surface,
    shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(22))),
    builder: (sheet) => SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
            maxHeight: MediaQuery.of(sheet).size.height * 0.88),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(18, 0, 18, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: AspectRatio(
                  aspectRatio: 2,
                  child: BannerImage(
                      url: banner.imageUrl,
                      title: banner.title,
                      fit: BoxFit.contain),
                ),
              ),
              const SizedBox(height: 14),
              Text(banner.title,
                  style: AppTextStyles.labelLarge.copyWith(fontSize: 18)),
              if (banner.body.trim().isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(banner.body, style: AppTextStyles.bodyMedium),
              ],
              const SizedBox(height: 16),
              if (banner.hasLink)
                FilledButton.icon(
                  onPressed: () => openBannerLink(sheet, banner),
                  icon: const Icon(Icons.open_in_new, size: 18),
                  label: Text(banner.buttonText),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    backgroundColor: AppColors.primary,
                  ),
                )
              else
                OutlinedButton(
                  onPressed: () => Navigator.of(sheet).pop(),
                  style: OutlinedButton.styleFrom(
                      minimumSize: const Size.fromHeight(46)),
                  child: const Text('Close'),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}
