import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show ScrollCacheExtent;
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:geolocator/geolocator.dart';
import 'package:local_auth/local_auth.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

import 'lifebuoy_chat.dart';
import 'lifebuoy_chat_history.dart';
import 'lifebuoy_exchange_order.dart';
import 'lifebuoy_illustration.dart';
import 'lifebuoy_post_order.dart';
import 'lifebuoy_lightmesh_banner.dart';
import 'lifebuoy_rating.dart';
import 'lifebuoy_search.dart';
import 'lifebuoy_service_order.dart';

part 'lifebuoy_districts.dart';
part 'lifebuoy_exchange.dart';
part 'lifebuoy_lists.dart';
part 'lifebuoy_moderation.dart';
part 'lifebuoy_signin.dart';
part 'lifebuoy_settings.dart';

void main() {
  if (defaultTargetPlatform == TargetPlatform.android) {
    runApp(const LifebuoyApp());
    return;
  }
  final binding = WidgetsFlutterBinding.ensureInitialized();
  binding.deferFirstFrame();
  runApp(LifebuoyApp(onStartupReady: binding.allowFirstFrame));
}

typedef Json = Map<String, dynamic>;

class _BlockedContentException extends FormatException {
  const _BlockedContentException() : super('內容未能刊登。請移除不當字眼後重試。');
}

class LifebuoyApp extends StatelessWidget {
  const LifebuoyApp({super.key, this.onStartupReady});

  final VoidCallback? onStartupReady;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: '社區救生圈',
    debugShowCheckedModeBanner: false,
    theme: _lifebuoyTheme(),
    // Android keeps the native illustration visible until Flutter draws the home page.
    home: defaultTargetPlatform == TargetPlatform.android
        ? const LifebuoyHome()
        : _LifebuoyStartup(onStartupReady: onStartupReady),
  );
}

class _LifebuoyStartup extends StatefulWidget {
  const _LifebuoyStartup({this.onStartupReady});

  final VoidCallback? onStartupReady;

  @override
  State<_LifebuoyStartup> createState() => _LifebuoyStartupState();
}

class _LifebuoyStartupState extends State<_LifebuoyStartup>
    with SingleTickerProviderStateMixin {
  late final _intro = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 2200),
    animationBehavior: AnimationBehavior.preserve,
  );
  bool _introScheduled = false;
  bool _artUnavailable = false;
  late final Animation<double> _opacity = _intro
      .drive(CurveTween(curve: const Interval(0.8, 1, curve: Curves.easeOut)))
      .drive(Tween(begin: 1.0, end: 0.0));

  @override
  void initState() {
    super.initState();
    _intro.addStatusListener((status) {
      if (status == AnimationStatus.completed) setState(() {});
    });
  }

  void _finishIntroAfterFrame({bool skip = false}) {
    if (_introScheduled) return;
    _introScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      widget.onStartupReady?.call();
      if (skip) {
        setState(() => _artUnavailable = true);
      } else {
        _intro.forward();
      }
    });
  }

  @override
  void dispose() {
    _intro.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      const LifebuoyHome(),
      if (!_intro.isCompleted && !_artUnavailable)
        FadeTransition(
          opacity: _opacity,
          child: AbsorbPointer(
            child: ColoredBox(
              color: const Color(0xfff6ebd8),
              child: Image.asset(
                'assets/images/lifebuoy/launch.webp',
                fit: BoxFit.cover,
                semanticLabel: '香港街坊在街市互相幫忙',
                frameBuilder: (_, child, frame, _) {
                  if (frame != null) _finishIntroAfterFrame();
                  return child;
                },
                errorBuilder: (_, _, _) {
                  _finishIntroAfterFrame(skip: true);
                  return const SizedBox.expand();
                },
              ),
            ),
          ),
        ),
    ],
  );
}

ThemeData _lifebuoyTheme() {
  final colors = ColorScheme.fromSeed(seedColor: const Color(0xff006a61));
  const corners = BorderRadius.all(Radius.circular(12));
  final buttonShape = RoundedRectangleBorder(borderRadius: corners);
  const buttonPadding = EdgeInsets.symmetric(horizontal: 14, vertical: 10);
  return ThemeData(
    colorScheme: colors,
    scaffoldBackgroundColor: const Color(0xfff3f7f5),
    appBarTheme: AppBarTheme(
      backgroundColor: colors.surface,
      scrolledUnderElevation: 0,
    ),
    navigationBarTheme: NavigationBarThemeData(
      height: 68,
      backgroundColor: colors.surface,
      indicatorColor: colors.secondaryContainer,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: buttonPadding,
        shape: buttonShape,
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: buttonPadding,
        shape: buttonShape,
        side: BorderSide(color: colors.outlineVariant),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        minimumSize: const Size(0, 44),
        padding: buttonPadding,
        shape: buttonShape,
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: colors.surface,
      border: const OutlineInputBorder(borderRadius: corners),
      enabledBorder: OutlineInputBorder(
        borderRadius: corners,
        borderSide: BorderSide(color: colors.outlineVariant),
      ),
    ),
    dialogTheme: DialogThemeData(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      actionsPadding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
    ),
  );
}

class LifebuoyHome extends StatefulWidget {
  const LifebuoyHome({super.key, this.fetchPublicBoard});

  final Future<Json> Function()? fetchPublicBoard;

  @override
  State<LifebuoyHome> createState() => _LifebuoyHomeState();
}

class _LifebuoyHomeState extends State<LifebuoyHome> {
  static const endpoint = String.fromEnvironment(
    'LIFEBUOY_API_URL',
    defaultValue: 'https://lifebuoy.aieco.hk',
  );
  final title = TextEditingController();
  final area = TextEditingController();
  final duration = TextEditingController(text: '30');
  final postSearch = TextEditingController();
  final blockedMembers = ValueNotifier<Map<String, String>>({});
  final timeSearch = TextEditingController();
  final memberSearch = TextEditingController();
  final memberResults = <Json>[];
  String memberDistrict = 'all';
  int memberPage = 1;
  bool memberLoading = false;
  bool memberHasMore = false;
  bool memberLoadFailed = false;
  int memberRequest = 0;
  Timer? memberSearchTimer;
  final exchangeSearch = TextEditingController();
  final random = Random.secure();
  final localAuth = LocalAuthentication();
  final sessionStorage = const FlutterSecureStorage(
    aOptions: AndroidOptions(storageNamespace: 'lifebuoy_login'),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.unlocked_this_device,
    ),
  );
  final biometricStorage = const FlutterSecureStorage(
    aOptions: AndroidOptions.biometric(
      enforceBiometrics: true,
      requireBiometricsPerOperation: true,
      biometricType: AndroidBiometricType.strongBiometricOnly,
      biometricPromptTitle: '社區救生圈',
      biometricPromptSubtitle: '請驗證裝置生物認證',
      biometricPromptNegativeButton: '取消',
    ),
    iOptions: IOSOptions(
      accessibility: KeychainAccessibility.unlocked_this_device,
      accessControlFlags: [AccessControlFlag.biometryCurrentSet],
    ),
  );
  static final biometricKey =
      'lifebuoy.session.${Uri.encodeComponent(endpoint)}';
  static final biometricPreference = '$biometricKey.enabled';
  static final rememberedSessionKey = '$biometricKey.remembered';
  bool get remembersSessions =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.android ||
          defaultTargetPlatform == TargetPlatform.iOS);
  bool get biometricPlatform =>
      !kIsWeb && (Platform.isAndroid || Platform.isIOS);
  bool biometricSaved = false;
  Json? home;
  Json? draft;
  String? activeToken;
  String kind = 'request';
  String? error;
  bool busy = false;
  bool boardLoading = true;
  bool boardUnavailable = false;
  Future<void>? boardRequest;
  Timer? exchangeRefreshTimer;
  bool exchangeRefreshInFlight = false;
  int homeRevision = 0;
  int chatRevision = 0;
  final chatHistory = LifebuoyChatHistory(relayUrl: LifebuoyChat.relay);
  int tab = 0;
  String postFilter = 'all';
  _TimeTab timeTab = _TimeTab.services;
  _ExchangeTab exchangeTab = _ExchangeTab.browse;

  void selectPostFilter(String value) => setState(() => postFilter = value);
  void selectTimeTab(_TimeTab value) {
    setState(() => timeTab = value);
    if (value == _TimeTab.members) resetMemberDirectory();
  }

  void resetMemberDirectory({bool debounce = false}) {
    memberSearchTimer?.cancel();
    final request = ++memberRequest;
    setState(() {
      memberResults.clear();
      memberPage = 1;
      memberHasMore = false;
      memberLoadFailed = false;
      memberLoading = true;
    });
    if (debounce) {
      memberSearchTimer = Timer(
        const Duration(milliseconds: 300),
        () => unawaited(fetchMembers(request)),
      );
    } else {
      unawaited(fetchMembers(request));
    }
  }

  Future<void> fetchMembers(int request) async {
    final session = activeToken;
    if (session == null) return;
    setState(() {
      memberLoading = true;
      memberLoadFailed = false;
    });
    final params = Uri(
      queryParameters: {
        'page': '$memberPage',
        if (memberDistrict != 'all') 'district': memberDistrict,
        if (memberSearch.text.trim().isNotEmpty)
          'search': memberSearch.text.trim(),
      },
    );
    try {
      final response = await api('members?${params.query}');
      if (!mounted || request != memberRequest || session != activeToken) {
        return;
      }
      final members = (response['members'] as List).cast<Json>();
      setState(() {
        memberResults.addAll(members);
        memberHasMore = response['has_more'] == true;
        memberPage++;
        memberLoading = false;
      });
    } catch (_) {
      if (!mounted || request != memberRequest || session != activeToken) {
        return;
      }
      setState(() {
        memberLoadFailed = true;
        memberLoading = false;
      });
    }
  }

  void selectExchangeTab(_ExchangeTab value) => setState(() {
    exchangeTab = value;
    exchangeSearch.clear();
  });
  void openTimeBankServices() => setState(() {
    tab = 1;
    timeTab = _TimeTab.services;
    timeSearch.clear();
  });
  void updateSearch() => setState(() {});
  void updateBlockedMembers(Map<String, String> next) =>
      setState(() => blockedMembers.value = next);

  @override
  void initState() {
    super.initState();
    unawaited(run(restoreSession));
    unawaited(restoreBlockedMembers());
    exchangeRefreshTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      unawaited(refreshExchangeInBackground());
    });
  }

  @override
  void dispose() {
    exchangeRefreshTimer?.cancel();
    title.dispose();
    area.dispose();
    duration.dispose();
    postSearch.dispose();
    blockedMembers.dispose();
    timeSearch.dispose();
    memberSearchTimer?.cancel();
    memberSearch.dispose();
    exchangeSearch.dispose();
    super.dispose();
  }

  static final draftPrefix = 'lifebuoy.draft.${Uri.encodeComponent(endpoint)}.';
  String draftKey(String member) =>
      '$draftPrefix${account?['community_id']}.$member';
  Json? get account => home?['account'] as Json?;
  List<Json> list(String key) {
    final records = (home?[key] as List? ?? []).cast<Json>();
    if (key != 'posts' && key != 'items') return records;
    return records
        .where(
          (row) => !blockedMembers.value.containsKey(
            listingAuthorKey(row, item: key == 'items'),
          ),
        )
        .toList();
  }

  Future<Json> api(String path, [Json? data]) async {
    final session = activeToken;
    final base = Uri.tryParse(endpoint);
    if (base == null ||
        !base.hasAuthority ||
        base.userInfo.isNotEmpty ||
        (base.scheme != 'https' && !(kDebugMode && base.scheme == 'http'))) {
      throw const FormatException('請設定 LIFEBUOY_API_URL');
    }
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 8);
    try {
      final url = base.resolve('/api/v1/$path');
      final request = await client.openUrl(data == null ? 'GET' : 'POST', url);
      request.followRedirects = false;
      if (session != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $session');
      }
      if (data != null) {
        request.headers.contentType = ContentType.json;
        request.write(jsonEncode(data));
      }
      final response = await request.close().timeout(
        const Duration(seconds: 12),
      );
      if (path == 'board' &&
          (response.statusCode == 408 ||
              response.statusCode == 429 ||
              response.statusCode >= 500)) {
        throw HttpException(
          'Public board HTTP ${response.statusCode}',
          uri: url,
        );
      }
      final body = await utf8.decoder
          .bind(response)
          .join()
          .timeout(const Duration(seconds: 12));
      final result = jsonDecode(body) as Json;
      if (response.statusCode >= 400) {
        if (response.statusCode == 429 &&
            result['statusMessage'] == 'verification_rate_limited') {
          if (result['data'] case {
            'retry_after_seconds': final int waitSeconds,
            'sends_remaining': final int remaining,
          }) {
            throw _WhatsAppResendLimit(waitSeconds, remaining);
          }
        }
        if (response.statusCode == 422 &&
            result['statusMessage'] == 'content_blocked') {
          throw const _BlockedContentException();
        }
        if (response.statusCode == 401 &&
            const {
              'invalid_token',
              'token_required',
            }.contains(result['statusMessage']) &&
            session != null &&
            session == activeToken) {
          await endLocalSession();
          if (mounted) unawaited(loadPublicBoard());
        }
        throw FormatException(switch (result['statusMessage']) {
          'insufficient_balance' => '付款方可用時間不足，這筆服務尚未入帳。',
          'match_insufficient_balance' => '付款方的可用時間不足，未能配對此服務。請先增加可用時間。',
          'confirmation_location_required' ||
          'confirmation_location_inaccurate' ||
          'confirmation_location_stale' => '未能核對你的定位，請在服務紀錄補交定位後再試。',
          'partner_confirmation_location_stale' ||
          'partner_confirmation_location_required' => '對方尚未儲存定位，請對方在服務紀錄補交定位。',
          'confirmation_locations_too_close' => '雙方定位距離為 5 米或以內，這筆服務不能轉帳。',
          'confirmation_distance_uncertain' =>
            '目前定位不夠清晰，系統不能確認服務地點。請雙方移到戶外或窗邊更新定位後再試。',
          'invalid_verification_phone' => '請輸入有效 WhatsApp 電話號碼。香港號碼可輸入 8 位數字。',
          'invalid_verification_code' => '驗證碼無效、已過期或嘗試次數過多，請重新取得驗證碼。',
          'verification_rate_limited' => '請稍後再取得驗證碼。',
          'verification_unavailable' => 'WhatsApp 驗證暫未開啟，請稍後再試。',
          'verification_send_failed' => '未能發送 WhatsApp 驗證碼，請稍後再試。',
          'invalid_token' || 'token_required' => '登入已失效，請重新登入',
          'incorrect_credentials' => '使用者名稱或密碼錯誤',
          'incorrect_current_password' => '現有密碼不正確',
          'member_account_required' => '此功能只適用於會員帳戶',
          'district_conflict' => '暫時無法轉往此區，請稍後再試',
          'retry_transaction' => '資料正在更新，請稍後再試',
          'invalid_username' => '使用者名稱須為 3 至 32 個英文字母、數字或底線',
          'invalid_password' => '密碼須至少 12 個字元，且不得超過 256 位元組',
          'invalid_name' => '請輸入顯示名稱（最多 100 個字元）',
          'username_taken' => '此使用者名稱已被使用',
          'verified_phone_taken' => '這個 WhatsApp 號碼已綁定帳號，請用原有帳號登入。',
          'district_required' || 'invalid_district' => '請選擇香港十八區之一',
          'registration_unavailable' => '暫時無法註冊，請稍後重試',
          'try_again_later' => '嘗試次數過多，請稍後再試',
          'minutes_mismatch' => '分鐘數與約定不符',
          'service_cancelled' => '這項配對已取消，請返回列表。',
          'invalid_phone' => '請輸入 8 至 15 位電話號碼，可加國際區號。',
          'contact_unavailable' => '服務已結束，無法修改聯絡資料。',
          'service_not_cancellable' => '服務已入帳或更正，無法取消。',
          'not_awaiting_agreement' ||
          'not_awaiting_confirmation' => '服務狀態已更新，請重新整理。',
          'already_matched' => '此服務已有配對',
          'rating_exists' => '你已為這筆紀錄評分。',
          'rating_unavailable' => '這筆紀錄已無法評分。',
          'content_not_found' => '內容已下架或無法找到。',
          'trade_disputed' => '這筆紀錄正在處理申訴。',
          _ => '操作未完成（${response.statusCode}）',
        });
      }
      return result;
    } finally {
      client.close(force: true);
    }
  }

  Future<void> run(Future<void> Function() work) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await work();
    } catch (e) {
      if (mounted) {
        setState(
          () => error = e is FormatException ? e.message : '暫時無法確認結果，請連線後重試',
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() async {
    homeRevision++;
    if (activeToken == null) return loadPublicBoard();
    final session = activeToken;
    final restoringAccount = account == null;
    final current = await api('home');
    if (!mounted || activeToken != session) return;
    setState(() => home = current);
    if (timeTab == _TimeTab.members) resetMemberDirectory();
    if (restoringAccount) await restoreDraft();
  }

  Future<void> refreshExchangeInBackground() async {
    final session = activeToken;
    if (!mounted ||
        tab != 2 ||
        session == null ||
        busy ||
        exchangeRefreshInFlight) {
      return;
    }
    exchangeRefreshInFlight = true;
    final revision = homeRevision;
    try {
      final current = await api('home');
      if (!mounted ||
          tab != 2 ||
          activeToken != session ||
          busy ||
          revision != homeRevision) {
        return;
      }
      setState(() => home = current);
    } catch (_) {
      // Keep the current list visible and retry on the next refresh.
    } finally {
      exchangeRefreshInFlight = false;
    }
  }

  Future<void> loadPublicBoard() =>
      boardRequest ??= fetchBoard().whenComplete(() => boardRequest = null);

  Future<void> fetchBoard() async {
    if (!mounted || activeToken != null) return;
    setState(() {
      boardLoading = true;
      boardUnavailable = false;
    });
    try {
      final load = widget.fetchPublicBoard ?? () => api('board');
      Json board;
      try {
        board = await load();
      } catch (error) {
        if (error is! SocketException &&
            error is! TimeoutException &&
            error is! HttpException) {
          rethrow;
        }
        await Future<void>.delayed(const Duration(milliseconds: 500));
        if (!mounted || activeToken != null) return;
        board = await load();
      }
      if (board['posts'] is! List || board['items'] is! List) {
        throw const FormatException('Invalid public board response');
      }
      if (mounted && activeToken == null) setState(() => home = board);
    } catch (_) {
      if (mounted && activeToken == null) {
        setState(() => boardUnavailable = true);
      }
    } finally {
      if (mounted) setState(() => boardLoading = false);
    }
  }

  Future<void> signin() async {
    if (busy) return;
    if (activeToken != null) return run(refresh);
    final session = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => _AccountPage(
          api: passwordAuth,
          biometricLogin: biometricSaved ? readBiometricSession : null,
        ),
      ),
    );
    if (session == null || !mounted) return;
    await run(() async {
      activeToken = session;
      await rememberSession(session);
      await refresh();
    });
  }

  Future<void> restoreSession() async {
    String? session;
    try {
      if (remembersSessions) {
        final prefs = await SharedPreferences.getInstance();
        final locked = prefs.getBool(biometricPreference) ?? false;
        if (!mounted) return;
        setState(() => biometricSaved = locked);
        if (!locked) {
          session = await sessionStorage.read(key: rememberedSessionKey);
        }
      }
    } on PlatformException {
      // Password login stays available if secure storage is unavailable.
    }
    if (!mounted) return;
    if (session == null) {
      unawaited(loadPublicBoard());
      return;
    }
    setState(() => boardLoading = false);
    activeToken = session;
    await refresh();
  }

  Future<void> rememberSession(String session) async {
    if (!remembersSessions || biometricSaved) return;
    try {
      await sessionStorage.write(key: rememberedSessionKey, value: session);
    } on PlatformException {
      if (mounted) setState(() => error = '未能在這部裝置保留登入');
    }
  }

  Future<void> forgetBiometricSession() async {
    if (!biometricPlatform) return;
    await biometricStorage.delete(key: biometricKey);
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(biometricPreference);
    if (mounted) setState(() => biometricSaved = false);
  }

  Future<void> discardInvalidBiometricSession() async {
    try {
      await forgetBiometricSession();
    } on PlatformException {
      if (mounted) setState(() => biometricSaved = false);
    }
  }

  Future<void> enableBiometricSession() async {
    final session = activeToken;
    if (session == null) return;
    try {
      if ((await localAuth.getAvailableBiometrics()).isEmpty) {
        throw const FormatException('請先在手機設定登記指紋或生物認證');
      }
      // Password login with another account must replace the saved session.
      await biometricStorage.write(key: biometricKey, value: session);
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool(biometricPreference, true);
      if (mounted) setState(() => biometricSaved = true);
      await sessionStorage.delete(key: rememberedSessionKey);
    } on PlatformException {
      throw const FormatException('未能啟用生物認證，請檢查手機設定後重試');
    } on LocalAuthException {
      throw const FormatException('未能啟用生物認證，請檢查手機設定後重試');
    }
  }

  Future<String?> readBiometricSession() async {
    try {
      final session = await biometricStorage.read(key: biometricKey);
      if (session != null) return session;
      await discardInvalidBiometricSession();
    } on PlatformException {
      throw const FormatException('未能完成生物認證，請重試或使用密碼登入');
    }
    throw const FormatException('裝置登入憑證已失效，請使用密碼登入');
  }

  Future<Json> passwordAuth(String path, [Json? data]) async {
    final result = await api(path, data);
    if (result['token'] is String && biometricSaved) {
      await discardInvalidBiometricSession();
    }
    return result;
  }

  Future<void> disableBiometricSession() async {
    await forgetBiometricSession();
    if (activeToken case final String session) await rememberSession(session);
  }

  Future<void> restoreDraft() async {
    final member = account?['id']?.toString();
    if (!mounted || member == null) return;
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(draftKey(member));
    if (saved != null && mounted) {
      final value = jsonDecode(saved) as Json;
      setState(() {
        draft = value;
        kind = value['kind'] as String;
        title.text = value['title'] as String;
        area.text = value['area'] as String;
        duration.text = (value['minutes'] ?? 30).toString();
      });
    }
  }

  void clearSession() {
    if (!mounted) return;
    memberSearchTimer?.cancel();
    memberRequest++;
    setState(() {
      activeToken = null;
      home = null;
      draft = null;
      kind = 'request';
      title.clear();
      area.clear();
      duration.text = '30';
      timeTab = _TimeTab.services;
      memberSearch.clear();
      memberDistrict = 'all';
      memberResults.clear();
      memberPage = 1;
      memberLoading = false;
      memberHasMore = false;
      memberLoadFailed = false;
    });
  }

  Future<void> signout() async {
    try {
      await api('auth/logout', {});
    } finally {
      try {
        await endLocalSession();
      } finally {
        await loadPublicBoard();
      }
    }
  }

  Future<void> endLocalSession() async {
    clearSession();
    try {
      if (remembersSessions) {
        await sessionStorage.delete(key: rememberedSessionKey);
      }
    } on PlatformException {
      if (mounted) setState(() => error = '未能清除這部裝置的登入憑證');
    } finally {
      if (biometricSaved) await discardInvalidBiometricSession();
    }
  }

  Future<void> openUserSettings() async {
    final member = account;
    if (member == null) return;
    final result = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        builder: (_) => _UserSettingsPage(
          account: member,
          api: api,
          onWhatsAppVerified: () {
            final current = account;
            if (mounted && current != null && current['id'] == member['id']) {
              setState(() => current['whatsapp_verified'] = true);
              unawaited(run(refresh));
            }
          },
        ),
      ),
    );
    if (!mounted || result == null) return;
    if (result == 'profile') {
      await run(() async {
        final oldDistrict = account?['community_id'];
        await refresh();
        if (mounted && oldDistrict != account?['community_id']) {
          setState(() {
            draft = null;
            kind = 'request';
            title.clear();
            area.clear();
            duration.text = '30';
          });
          await restoreDraft();
        }
      });
      return;
    }
    if (result == 'delete') {
      setState(() => chatRevision++);
      postSearch.clear();
      timeSearch.clear();
      exchangeSearch.clear();
    }
    await endLocalSession();
    if (result == 'delete') {
      try {
        await chatHistory.eraseMember(member['id'] as String);
      } catch (_) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('帳戶已刪除，但暫時無法清理手機上的聊天紀錄。')),
          );
        }
      }
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(result == 'delete' ? '帳戶已刪除' : '密碼已更新，請重新登入')),
    );
    await loadPublicBoard();
    if (result == 'delete') {
      final prefs = await SharedPreferences.getInstance();
      final suffix = '.${member['id']}';
      for (final key in prefs.getKeys()) {
        if (key.startsWith(draftPrefix) && key.endsWith(suffix)) {
          await prefs.remove(key);
        }
      }
    }
  }

  String newId() {
    final bytes = List.generate(16, (_) => random.nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
        '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
  }

  Future<void> publish() async {
    if (title.text.trim().isEmpty || area.text.trim().isEmpty) {
      throw const FormatException('請填寫標題及大致區域');
    }
    final minutes = int.tryParse(duration.text);
    if (kind != 'free' && (minutes == null || minutes < 1 || minutes > 1440)) {
      throw const FormatException('請輸入 1 至 1440 的整數分鐘');
    }
    final payload = <String, dynamic>{
      'id': draft?['id'] ?? newId(),
      'kind': kind,
      'title': title.text.trim(),
      'area': area.text.trim(),
      'minutes': kind == 'free' ? null : minutes,
    };
    if (draft != null && jsonEncode(draft) != jsonEncode(payload)) {
      throw const FormatException('請先重送原草稿，或放棄原草稿再刊登');
    }
    final prefs = await SharedPreferences.getInstance();
    final key = draftKey(account!['id'].toString());
    await prefs.setString(key, jsonEncode(payload));
    if (mounted) setState(() => draft = payload);
    try {
      await api('posts', payload);
    } on _BlockedContentException {
      // The server rejected publication. Keep the input editable.
      await prefs.remove(key);
      if (mounted) setState(() => draft = null);
      rethrow;
    }
    await prefs.remove(key);
    if (mounted) {
      setState(() {
        draft = null;
        title.clear();
        area.clear();
      });
    }
    await refresh();
  }

  Future<void> discardDraft() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(draftKey(account!['id'].toString()));
    if (mounted) setState(() => draft = null);
  }

  Future<void> mutate(String path, Json data) async {
    homeRevision++;
    await api(path, data);
    await refresh();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('社區救生圈'),
      actions: [
        if (tab != 3)
          IconButton(
            tooltip: '內容安全',
            onPressed: openContentSafety,
            icon: const Icon(Icons.shield_outlined),
          ),
        if (tab != 3)
          IconButton(
            tooltip: '更新',
            onPressed: busy ? null : () => run(refresh),
            icon: const Icon(Icons.refresh),
          ),
        if (activeToken == null)
          IconButton(
            tooltip: '登入或註冊',
            onPressed: busy ? null : signin,
            icon: const Icon(Icons.person_outline),
          )
        else
          PopupMenuButton<String>(
            tooltip: '用戶設定',
            icon: const Icon(Icons.manage_accounts_outlined),
            enabled: !busy,
            itemBuilder: (_) => [
              if (account != null)
                const PopupMenuItem(value: 'settings', child: Text('用戶設定')),
              if (account != null && biometricPlatform)
                PopupMenuItem(
                  value: biometricSaved ? 'disable' : 'enable',
                  child: Text(biometricSaved ? '停用指紋／生物認證登入' : '啟用指紋／生物認證登入'),
                ),
              if (biometricSaved)
                const PopupMenuItem(value: 'lock', child: Text('鎖定帳戶')),
              const PopupMenuItem(value: 'logout', child: Text('登出')),
            ],
            onSelected: (action) => action == 'settings'
                ? openUserSettings()
                : run(switch (action) {
                    'enable' => enableBiometricSession,
                    'disable' => disableBiometricSession,
                    'lock' => () async {
                      clearSession();
                      await loadPublicBoard();
                    },
                    _ => signout,
                  }),
          ),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          if (busy) const LinearProgressIndicator(),
          if (error != null)
            Padding(
              padding: const EdgeInsets.all(12),
              child: Text(
                error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          Expanded(
            child: IndexedStack(
              index: tab,
              children: [
                feed(),
                timeBank(),
                exchangeBoard(),
                LifebuoyChat(
                  key: ValueKey(chatRevision),
                  history: chatHistory,
                  active: tab == 3,
                  memberId: account?['id'] as String?,
                  memberDisplayName: account?['name'] as String?,
                  signIn: signin,
                  prepareMessage: (text) async {
                    final messageId = newId();
                    final result = await api('chat/messages', {
                      'message_id': messageId,
                      'text': text,
                    });
                    return (
                      messageId: messageId,
                      senderId: result['sender_id'] as String,
                    );
                  },
                  report: submitContentReport,
                  notifyBlock: notifyBlock,
                  checkModeration: (keys, senders) => api('moderation/chat', {
                    'keys': keys,
                    'senders': senders,
                  }),
                ),
              ],
            ),
          ),
        ],
      ),
    ),
    bottomNavigationBar: NavigationBar(
      selectedIndex: tab,
      onDestinationSelected: (value) {
        FocusScope.of(context).unfocus();
        setState(() => tab = value);
        if (value == 2) unawaited(refreshExchangeInBackground());
      },
      destinations: const [
        NavigationDestination(
          icon: Icon(Icons.volunteer_activism_outlined),
          label: '社區互助',
        ),
        NavigationDestination(icon: Icon(Icons.schedule), label: '時間銀行'),
        NavigationDestination(icon: Icon(Icons.swap_horiz), label: '交換'),
        NavigationDestination(
          icon: Icon(Icons.chat_bubble_outline),
          label: '光網聊天',
        ),
      ],
    ),
  );
}
