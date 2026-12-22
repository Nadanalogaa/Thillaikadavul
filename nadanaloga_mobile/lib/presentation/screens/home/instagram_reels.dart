import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:video_player/video_player.dart';

import '../../../config/theme/app_colors.dart';
import '../../../config/theme/app_text_styles.dart';
import '../../../core/constants/api_endpoints.dart';
import '../../../core/network/api_client.dart';
import '../../../core/utils/app_link_opener_stub.dart'
    if (dart.library.js_interop) '../../../core/utils/app_link_opener_web.dart';
import '../../widgets/app_message.dart';

/// The academy's latest Instagram reels, pulled hourly by the server from
/// nadanaloga_chennai. Reels play inside the app; "Open in Instagram" and
/// "Follow" jump to Instagram for likes, comments and following (no outside
/// app can do those for the user).
class InstagramReel {
  final String id;
  final String caption;
  final String permalink;
  final String? thumbUrl;
  final String? videoUrl;

  const InstagramReel({
    required this.id,
    required this.caption,
    required this.permalink,
    this.thumbUrl,
    this.videoUrl,
  });

  factory InstagramReel.fromJson(Map<String, dynamic> j) {
    final t = j['thumb_url']?.toString();
    final v = j['video_url']?.toString();
    return InstagramReel(
      id: j['id'].toString(),
      caption: (j['caption'] ?? '').toString(),
      permalink: (j['permalink'] ?? '').toString(),
      thumbUrl: (t == null || t.isEmpty)
          ? null
          : (t.startsWith('http') ? t : '${ApiEndpoints.baseUrl}$t'),
      videoUrl: (v == null || v.isEmpty) ? null : v,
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

/// Follow: on the iPhone web app open the Instagram app itself (no pop-up
/// browser sheet to close); elsewhere the normal profile link.
Future<void> _openProfile(BuildContext context, String profileUrl) async {
  if (kIsWeb && isIosWeb) {
    final m = RegExp(r'instagram\.com/([A-Za-z0-9._]+)').firstMatch(profileUrl);
    final user = m?.group(1) ?? 'nadanaloga_chennai';
    await openAppLinkWithFallback('instagram://user?username=$user', profileUrl);
    return;
  }
  await _open(context, profileUrl);
}

Future<void> _open(BuildContext context, String url) async {
  final uri = Uri.tryParse(url);
  if (uri == null) return;
  final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) {
    AppMessage.error(context, "Couldn't open Instagram.");
  }
}

void _play(BuildContext context, InstagramFeed feed, int index) {
  final tapped = feed.reels[index];
  // Instagram does not hand out the video of some reels (those with licensed
  // music, mostly): they open in Instagram itself, and the player swipes
  // through the ones that can play here.
  if (tapped.videoUrl == null) {
    _open(context, tapped.permalink);
    return;
  }
  final playable = feed.reels.where((r) => r.videoUrl != null).toList();
  Navigator.of(context).push(MaterialPageRoute(
    builder: (_) => InstagramReelPlayerScreen(
        feed: InstagramFeed(reels: playable, profileUrl: feed.profileUrl),
        initialIndex: playable.indexOf(tapped)),
  ));
}

const _instaPink = Color(0xFFDD2A7B);
const _instaGradient = LinearGradient(
  begin: Alignment.bottomLeft,
  end: Alignment.topRight,
  colors: [Color(0xFFF58529), _instaPink, Color(0xFF8134AF)],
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

Widget _cover(InstagramReel reel, {BoxFit fit = BoxFit.cover}) {
  final placeholder = Container(
    decoration: const BoxDecoration(gradient: _instaGradient),
    child: const Center(
      child: Icon(Icons.movie_outlined, color: Colors.white70, size: 28),
    ),
  );
  if (reel.thumbUrl == null) return placeholder;
  return CachedNetworkImage(
    imageUrl: reel.thumbUrl!,
    fit: fit,
    placeholder: (_, __) => Container(color: Colors.black12),
    errorWidget: (_, __, ___) => placeholder,
  );
}

/// One reel cover: 9:16 picture, a play mark, rounded corners.
class _ReelTile extends StatelessWidget {
  final InstagramReel reel;
  final VoidCallback onTap;
  final double radius;

  const _ReelTile({required this.reel, required this.onTap, this.radius = 12});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: reel.caption.isEmpty ? 'Play reel' : reel.caption,
      child: Material(
        color: AppColors.divider,
        borderRadius: BorderRadius.circular(radius),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _cover(reel),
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

class _FollowButton extends StatelessWidget {
  final String profileUrl;
  final bool onDark;
  const _FollowButton({required this.profileUrl, this.onDark = false});

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 30,
      child: FilledButton.icon(
        onPressed: () => _openProfile(context, profileUrl),
        icon: const Icon(Icons.person_add_alt_1_rounded, size: 15),
        label: const Text('Follow'),
        style: FilledButton.styleFrom(
          backgroundColor: _instaPink,
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          textStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          visualDensity: VisualDensity.compact,
          side: onDark ? const BorderSide(color: Colors.white24) : null,
        ),
      ),
    );
  }
}

/// Compact card for the top of the family home: a title row with Follow and
/// "View all", and one sideways-scrolling row of the latest reels.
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
                child: Text('Our Instagram',
                    overflow: TextOverflow.ellipsis,
                    style: AppTextStyles.labelLarge
                        .copyWith(fontWeight: FontWeight.w600)),
              ),
              _FollowButton(profileUrl: feed.profileUrl),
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
          const SizedBox(height: 6),
          SizedBox(
            height: 124,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.only(right: 10),
              itemCount: reels.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, i) => SizedBox(
                width: 70,
                child: _ReelTile(
                    reel: reels[i], onTap: () => _play(context, feed, i)),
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
                  _FollowButton(profileUrl: feed.profileUrl),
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
                (_, i) => _ReelTile(
                    reel: feed.reels[i],
                    radius: 8,
                    onTap: () => _play(context, feed, i)),
                childCount: feed.reels.length,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Full-screen player: swipe up for the next reel, tap to pause, a sound
/// switch, Follow at the top and "Open in Instagram" at the bottom.
class InstagramReelPlayerScreen extends StatefulWidget {
  final InstagramFeed feed;
  final int initialIndex;

  const InstagramReelPlayerScreen(
      {super.key, required this.feed, this.initialIndex = 0});

  @override
  State<InstagramReelPlayerScreen> createState() =>
      _InstagramReelPlayerScreenState();
}

class _InstagramReelPlayerScreenState extends State<InstagramReelPlayerScreen> {
  late final PageController _pages =
      PageController(initialPage: widget.initialIndex);
  late int _current = widget.initialIndex;
  // Browsers (iPhone Safari above all) only start a video by itself when it
  // is muted; the app starts with sound.
  bool _muted = kIsWeb;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reels = widget.feed.reels;
    final reel = reels[_current];
    final top = MediaQuery.of(context).padding.top;
    final bottom = MediaQuery.of(context).padding.bottom;
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          PageView.builder(
            controller: _pages,
            scrollDirection: Axis.vertical,
            itemCount: reels.length,
            onPageChanged: (i) => setState(() => _current = i),
            itemBuilder: (_, i) => _ReelPage(
              key: ValueKey(reels[i].id),
              reel: reels[i],
              active: i == _current,
              muted: _muted,
            ),
          ),
          // Top: back, account, Follow.
          Positioned(
            left: 0,
            right: 0,
            top: 0,
            child: Container(
              padding: EdgeInsets.fromLTRB(4, top + 4, 12, 16),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [Color(0x99000000), Colors.transparent],
                ),
              ),
              child: Row(
                children: [
                  IconButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                    icon: const Icon(Icons.arrow_back, color: Colors.white),
                    tooltip: 'Back',
                  ),
                  const _InstaBadge(size: 26),
                  const SizedBox(width: 8),
                  const Expanded(
                    child: Text('nadanaloga_chennai',
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w600,
                            fontSize: 14)),
                  ),
                  _FollowButton(
                      profileUrl: widget.feed.profileUrl, onDark: true),
                ],
              ),
            ),
          ),
          // Bottom: caption, Open in Instagram, sound.
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: Container(
              padding: EdgeInsets.fromLTRB(16, 32, 8, bottom + 16),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.bottomCenter,
                  end: Alignment.topCenter,
                  colors: [Color(0xB3000000), Colors.transparent],
                ),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (reel.caption.isNotEmpty)
                          Text(reel.caption,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: Colors.white, fontSize: 13, height: 1.3)),
                        const SizedBox(height: 10),
                        OutlinedButton.icon(
                          onPressed: () => _open(context, reel.permalink),
                          icon: const Icon(Icons.open_in_new, size: 16),
                          label: const Text('Open in Instagram'),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.white,
                            side: const BorderSide(color: Colors.white70),
                            visualDensity: VisualDensity.compact,
                          ),
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    onPressed: () => setState(() => _muted = !_muted),
                    tooltip: _muted ? 'Sound on' : 'Sound off',
                    icon: Icon(
                        _muted ? Icons.volume_off_rounded : Icons.volume_up_rounded,
                        color: Colors.white,
                        size: 28),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// One reel in the player. Only the reel on screen holds a video; the others
/// show their cover until swiped to, so memory and data stay low.
class _ReelPage extends StatefulWidget {
  final InstagramReel reel;
  final bool active;
  final bool muted;

  const _ReelPage(
      {super.key, required this.reel, required this.active, required this.muted});

  @override
  State<_ReelPage> createState() => _ReelPageState();
}

class _ReelPageState extends State<_ReelPage> {
  VideoPlayerController? _video;
  bool _failed = false;
  bool _paused = false;

  @override
  void initState() {
    super.initState();
    if (widget.active) _start();
  }

  @override
  void didUpdateWidget(covariant _ReelPage old) {
    super.didUpdateWidget(old);
    if (widget.active && !old.active) _start();
    if (!widget.active && old.active) _stop();
    if (widget.muted != old.muted) _video?.setVolume(widget.muted ? 0 : 1);
  }

  Future<void> _start() async {
    final url = widget.reel.videoUrl;
    if (url == null) {
      setState(() => _failed = true);
      return;
    }
    final c = VideoPlayerController.networkUrl(Uri.parse(url));
    _video = c;
    _failed = false;
    _paused = false;
    try {
      await c.initialize();
      if (!mounted || _video != c) return;
      await c.setLooping(true);
      await c.setVolume(widget.muted ? 0 : 1);
      await c.play();
      setState(() {});
    } catch (e) {
      debugPrint('[Reel] video failed: $e');
      if (mounted && _video == c) setState(() => _failed = true);
    }
  }

  void _stop() {
    final c = _video;
    _video = null;
    c?.dispose();
    if (mounted) setState(() {});
  }

  void _togglePause() {
    final c = _video;
    if (c == null || !c.value.isInitialized) return;
    setState(() {
      _paused = !_paused;
      _paused ? c.pause() : c.play();
    });
  }

  @override
  void dispose() {
    _video?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = _video;
    final ready = c != null && c.value.isInitialized;
    return GestureDetector(
      onTap: _togglePause,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (!ready) _cover(widget.reel),
          if (ready)
            FittedBox(
              fit: BoxFit.cover,
              clipBehavior: Clip.hardEdge,
              child: SizedBox(
                width: c.value.size.width,
                height: c.value.size.height,
                child: VideoPlayer(c),
              ),
            ),
          if (widget.active && !ready && !_failed)
            const Center(
                child: CircularProgressIndicator(color: Colors.white)),
          if (_failed)
            Center(
              child: Container(
                margin: const EdgeInsets.symmetric(horizontal: 40),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: Colors.black54,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Text(
                  "This reel can't play here. Tap Open in Instagram below to watch it.",
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white, fontSize: 13),
                ),
              ),
            ),
          if (ready && _paused)
            const Center(
              child: Icon(Icons.play_arrow_rounded,
                  color: Colors.white70, size: 72),
            ),
        ],
      ),
    );
  }
}
