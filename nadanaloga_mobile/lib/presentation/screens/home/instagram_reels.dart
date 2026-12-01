import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/constants/api_endpoints.dart';
import '../../../core/network/api_client.dart';

/// The academy's latest Instagram reels, pulled hourly by the server from
/// nadanaloga_chennai. Tapping a reel opens it in Instagram (or the browser),
/// so views and likes count on the academy's account.
class InstagramReel {
  final String id;
  final String caption;
  final String permalink;
  final String? thumbUrl;

  const InstagramReel({
    required this.id,
    required this.caption,
    required this.permalink,
    this.thumbUrl,
  });

  factory InstagramReel.fromJson(Map<String, dynamic> j) {
    final t = j['thumb_url']?.toString();
    return InstagramReel(
      id: j['id'].toString(),
      caption: (j['caption'] ?? '').toString(),
      permalink: (j['permalink'] ?? '').toString(),
      thumbUrl: (t == null || t.isEmpty)
          ? null
          : (t.startsWith('http') ? t : '${ApiEndpoints.baseUrl}$t'),
    );
  }
}

class InstagramFeed {
  final List<InstagramReel> reels;
  final String profileUrl;

  const InstagramFeed({required this.reels, required this.profileUrl});

  bool get isEmpty => reels.isEmpty;

  /// Never throws: no reels (or the strip turned off) simply hides the section.
  static Future<InstagramFeed?> load(ApiClient api) async {
    try {
      final res = await api.getInstagramReels();
      final data = res.data;
      if (data is! Map || data['enabled'] == false) return null;
      final list = (data['reels'] as List? ?? const [])
          .whereType<Map>()
          .map((m) => InstagramReel.fromJson(Map<String, dynamic>.from(m)))
          .where((r) => r.permalink.isNotEmpty)
          .toList();
      if (list.isEmpty) return null;
      return InstagramFeed(
        reels: list,
        profileUrl: (data['profile_url'] ??
                'https://www.instagram.com/nadanaloga_chennai/')
            .toString(),
      );
    } catch (_) {
      return null;
    }
  }
}

Future<void> _open(BuildContext context, String url) async {
  final uri = Uri.tryParse(url);
  if (uri == null) return;
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text("Couldn't open Instagram.")),
    );
  }
}

const _instaGradient = LinearGradient(
  begin: Alignment.bottomLeft,
  end: Alignment.topRight,
  colors: [Color(0xFFF58529), Color(0xFFDD2A7B), Color(0xFF8134AF)],
);

class _InstaBadge extends StatelessWidget {
  final double size;
  const _InstaBadge({this.size = 22});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        gradient: _instaGradient,
        borderRadius: BorderRadius.circular(size * 0.3),
      ),
      child: Icon(Icons.camera_alt_outlined,
          size: size * 0.62, color: Colors.white),
    );
  }
}

/// One reel cover: 9:16 picture, a play mark, rounded corners.
class _ReelTile extends StatelessWidget {
  final InstagramReel reel;
  final double radius;

  const _ReelTile({required this.reel, this.radius = 12});

  @override
  Widget build(BuildContext context) {
    final placeholder = Container(
      decoration: const BoxDecoration(gradient: _instaGradient),
      child: const Center(
        child: Icon(Icons.movie_outlined, color: Colors.white70, size: 28),
      ),
    );
    return Semantics(
      button: true,
      label: reel.caption.isEmpty ? 'Instagram reel' : reel.caption,
      child: Material(
        color: AppColors.divider,
        borderRadius: BorderRadius.circular(radius),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => _open(context, reel.permalink),
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (reel.thumbUrl == null)
                placeholder
              else
                CachedNetworkImage(
                  imageUrl: reel.thumbUrl!,
                  fit: BoxFit.cover,
                  placeholder: (_, __) => Container(color: AppColors.divider),
                  errorWidget: (_, __, ___) => placeholder,
                ),
              const DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    stops: [0.55, 1],
                    colors: [Colors.transparent, Color(0x99000000)],
                  ),
                ),
              ),
              const Positioned(
                left: 6,
                bottom: 6,
                child: Icon(Icons.play_arrow_rounded,
                    color: Colors.white, size: 20),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Compact card for the top of the family home: a title row with "View all"
/// and one sideways-scrolling row of the latest reels.
class InstagramReelsStrip extends StatelessWidget {
  final InstagramFeed feed;
  const InstagramReelsStrip({super.key, required this.feed});

  static const _max = 10;

  @override
  Widget build(BuildContext context) {
    final reels = feed.reels.take(_max).toList();
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 8, 4, 12),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.05),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const _InstaBadge(size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text('Latest from our Instagram',
                    style: AppTextStyles.labelLarge
                        .copyWith(fontWeight: FontWeight.w600)),
              ),
              TextButton(
                onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                    builder: (_) => InstagramReelsScreen(feed: feed))),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                ),
                child: const Text('View all'),
              ),
            ],
          ),
          const SizedBox(height: 4),
          SizedBox(
            height: 124,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.only(right: 10),
              itemCount: reels.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) => SizedBox(
                width: 70,
                child: _ReelTile(reel: reels[i]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// "View all": every reel in a three-column grid, with a follow button.
class InstagramReelsScreen extends StatelessWidget {
  final InstagramFeed feed;
  const InstagramReelsScreen({super.key, required this.feed});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(title: const Text('Instagram reels')),
      body: CustomScrollView(
        slivers: [
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 12),
              child: Row(
                children: [
                  const _InstaBadge(size: 40),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('nadanaloga_chennai',
                            style: AppTextStyles.labelLarge
                                .copyWith(fontWeight: FontWeight.w600)),
                        Text('${feed.reels.length} reels',
                            style: AppTextStyles.caption),
                      ],
                    ),
                  ),
                  FilledButton(
                    onPressed: () => _open(context, feed.profileUrl),
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFFDD2A7B),
                      visualDensity: VisualDensity.compact,
                    ),
                    child: const Text('Follow'),
                  ),
                ],
              ),
            ),
          ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 24),
            sliver: SliverGrid(
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                crossAxisCount: 3,
                mainAxisSpacing: 6,
                crossAxisSpacing: 6,
                childAspectRatio: 9 / 16,
              ),
              delegate: SliverChildBuilderDelegate(
                (_, i) => _ReelTile(reel: feed.reels[i], radius: 8),
                childCount: feed.reels.length,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
