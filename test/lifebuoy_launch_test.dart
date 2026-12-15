import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:aieco_share/main.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
  });

  testWidgets(
    'restores the saved session after app restart and clears it on logout',
    (tester) async {
      const endpoint = String.fromEnvironment(
        'LIFEBUOY_API_URL',
        defaultValue: 'https://lifebuoy.aieco.hk',
      );
      final key =
          'lifebuoy.session.${Uri.encodeComponent(endpoint)}.remembered';
      const session = 'test-session';
      FlutterSecureStorage.setMockInitialValues({key: session});

      final requests = <String>[];
      var offline = true;
      final http = _SessionHttpOverrides((path, authorization) {
        expect(authorization, 'Bearer $session');
        requests.add(path);
        if (offline) throw const SocketException('Offline');
        return path.endsWith('/logout')
            ? {'ok': true}
            : {
                'account': {'id': 'member', 'name': '街坊', 'balance': 60},
                'posts': <Json>[],
                'items': <Json>[],
              };
      });
      const storage = FlutterSecureStorage();
      await HttpOverrides.runWithHttpOverrides(() async {
        Widget app(Key key) => MaterialApp(
          home: LifebuoyHome(
            key: key,
            fetchPublicBoard: () async => {
              'posts': <Json>[],
              'items': <Json>[],
            },
          ),
        );
        await tester.pumpWidget(app(const ValueKey(1)));
        await tester.pumpAndSettle();
        expect(await storage.read(key: key), session);
        offline = false;
        await tester.pumpWidget(app(const ValueKey(2)));
        await tester.pumpAndSettle();
        expect(find.byTooltip('登入或註冊'), findsNothing);
        expect(requests, ['/api/v1/home', '/api/v1/home']);

        await tester.tap(find.byTooltip('用戶設定'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('登出'));
        await tester.pumpAndSettle();
        expect(requests.last, '/api/v1/auth/logout');
        expect(await storage.read(key: key), isNull);

        await tester.pumpWidget(app(const ValueKey(3)));
        await tester.pumpAndSettle();
        expect(find.byTooltip('登入或註冊'), findsOneWidget);
        expect(requests.length, 3);
      }, http);
    },
    variant: const TargetPlatformVariant({TargetPlatform.iOS}),
  );

  testWidgets(
    'settings shows the verified checkmark after WhatsApp verification',
    (tester) async {
      const endpoint = String.fromEnvironment(
        'LIFEBUOY_API_URL',
        defaultValue: 'https://lifebuoy.aieco.hk',
      );
      FlutterSecureStorage.setMockInitialValues({
        'lifebuoy.session.${Uri.encodeComponent(endpoint)}.remembered':
            'test-session',
      });
      final http = _SessionHttpOverrides((path, _) {
        if (path.endsWith('/whatsapp-code'))
          return {'challenge_id': 'test-challenge'};
        if (path.endsWith('/whatsapp-verify'))
          return {'whatsapp_verified': true};
        return {
          'account': {
            'id': 'member',
            'name': '街坊',
            'balance': 60,
            'community_id': 'hk-north',
            'whatsapp_verified': 0,
          },
          'posts': <Json>[],
          'items': <Json>[],
        };
      });
      await HttpOverrides.runWithHttpOverrides(() async {
        await tester.pumpWidget(const MaterialApp(home: LifebuoyHome()));
        await tester.pumpAndSettle();
        await tester.tap(find.byTooltip('用戶設定'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('用戶設定'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('尚未驗證 WhatsApp'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextFormField).first, '91234567');
        await tester.tap(find.text('發送 WhatsApp 驗證碼'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextFormField).last, '123456');
        await tester.tap(find.text('確認驗證'));
        await tester.pumpAndSettle();
        expect(find.text('此帳號已驗證'), findsOneWidget);
        expect(find.byIcon(Icons.check_circle), findsOneWidget);
        expect(
          tester
              .widget<ListTile>(find.widgetWithText(ListTile, 'WhatsApp 驗證'))
              .onTap,
          isNull,
        );
      }, http);
    },
    variant: const TargetPlatformVariant({TargetPlatform.iOS}),
  );

  for (final failures in [1, 2]) {
    testWidgets('iPad-sized launch recovers from $failures network failures', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(820, 1180);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);

      var attempts = 0;
      await tester.pumpWidget(
        MaterialApp(
          home: LifebuoyHome(
            fetchPublicBoard: () async {
              if (++attempts <= failures) {
                throw const SocketException('Network unavailable');
              }
              return {'posts': <Json>[], 'items': <Json>[]};
            },
          ),
        ),
      );
      expect(find.byType(AlertDialog), findsNothing);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 501));
      await tester.pumpAndSettle();
      expect(attempts, 2);
      if (failures == 2) {
        expect(find.text('暫時未能載入社區內容'), findsOneWidget);
        expect(find.text('目前沒有這類貼文'), findsNothing);
        await tester.tap(find.text('重試'));
        await tester.pumpAndSettle();
        expect(attempts, 3);
      }
      expect(find.text('暫時未能載入社區內容'), findsNothing);
      expect(find.text('目前沒有這類貼文'), findsOneWidget);
      expect(find.byType(AlertDialog), findsNothing);
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('withdrawn listings show their details without action buttons', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(820, 1180);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(
      MaterialApp(
        home: LifebuoyHome(
          fetchPublicBoard: () async => {
            'posts': <Json>[
              {
                'id': 'post',
                'title': '已下架的修理服務',
                'kind': 'request',
                'area': '北角',
                'author': '街坊',
                'author_id': 'a',
                'community_id': 'hk-eastern',
                'minutes': 30,
                'withdrawn': 1,
              },
            ],
            'items': <Json>[
              {
                'id': 'item',
                'title': '已下架的故事書',
                'wanted': '拼圖',
                'area': '北角',
                'owner_id': 'b',
                'community_id': 'hk-eastern',
                'withdrawn': 1,
                'reserved': 0,
              },
            ],
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('已下架的修理服務'), findsOneWidget);
    expect(find.text('提供協助'), findsNothing);
    await tester.tap(find.text('交換'));
    await tester.pumpAndSettle();
    expect(find.text('已下架的故事書'), findsOneWidget);
    expect(find.textContaining('想換 拼圖'), findsOneWidget);
    expect(find.text('提出交換'), findsNothing);
    expect(find.text('我的交換'), findsOneWidget);
    await tester.tap(find.text('我的交換'));
    await tester.pumpAndSettle();
    expect(find.text('登入查看我的交換'), findsOneWidget);
    expect(find.text('已下架的故事書'), findsNothing);
    await tester.tap(find.text('瀏覽物品'));
    await tester.pumpAndSettle();
    expect(find.text('已下架的故事書'), findsOneWidget);
  });

  testWidgets('available support offers appear before other posts', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(820, 1180);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    await tester.pumpWidget(
      MaterialApp(
        home: LifebuoyHome(
          fetchPublicBoard: () async => {
            'posts': <Json>[
              {
                'id': 'offer',
                'title': '提供服務',
                'kind': 'offer',
                'area': '東區',
                'author': '甲',
                'author_id': 'a',
                'community_id': 'hk-eastern',
                'minutes': 30,
              },
              {
                'id': 'request',
                'title': '需要協助',
                'kind': 'request',
                'area': '北區',
                'author': '乙',
                'author_id': 'b',
                'community_id': 'hk-north',
                'minutes': 30,
              },
            ],
            'items': <Json>[],
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      tester.getTopLeft(find.text('提供服務')).dy,
      lessThan(tester.getTopLeft(find.text('需要協助')).dy),
    );
  });

  testWidgets(
    'listing time displays stored local clock without adding eight hours',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(820, 1180);
      addTearDown(tester.view.resetDevicePixelRatio);
      addTearDown(tester.view.resetPhysicalSize);
      await tester.pumpWidget(
        MaterialApp(
          home: LifebuoyHome(
            fetchPublicBoard: () async => {
              'posts': <Json>[
                {
                  'id': 'clock-post',
                  'title': '時間測試',
                  'kind': 'offer',
                  'author': '街坊',
                  'author_id': 'author',
                  'area': '東區',
                  'community_id': 'hk-eastern',
                  'minutes': 30,
                  'created_at': '2026-12-06T18:05:07.377Z',
                },
              ],
              'items': <Json>[],
            },
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('18:05'), findsOneWidget);
      expect(find.textContaining('02:05'), findsNothing);
      expect(find.textContaining('香港時間'), findsNothing);
    },
  );
}

class _SessionHttpOverrides extends HttpOverrides {
  _SessionHttpOverrides(this.respond);

  final Json Function(String path, String? authorization) respond;

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      _SessionHttpClient(respond);
}

class _SessionHttpClient extends Fake implements HttpClient {
  _SessionHttpClient(this.respond);

  final Json Function(String path, String? authorization) respond;

  @override
  set connectionTimeout(Duration? value) {}

  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) async =>
      _SessionRequest((authorization) => respond(url.path, authorization));

  @override
  void close({bool force = false}) {}
}

class _SessionRequest extends Fake implements HttpClientRequest {
  _SessionRequest(this.respond);

  final Json Function(String? authorization) respond;

  @override
  final _SessionHeaders headers = _SessionHeaders();

  @override
  bool followRedirects = false;

  @override
  void write(Object? object) {}

  @override
  Future<HttpClientResponse> close() async =>
      _SessionResponse(respond(headers.authorization));
}

class _SessionHeaders extends Fake implements HttpHeaders {
  String? authorization;

  @override
  ContentType? contentType;

  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {
    if (name == HttpHeaders.authorizationHeader)
      authorization = value as String;
  }
}

class _SessionResponse extends StreamView<List<int>>
    implements HttpClientResponse {
  _SessionResponse(Json json)
    : super(Stream.value(utf8.encode(jsonEncode(json))));

  @override
  int get statusCode => 200;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
