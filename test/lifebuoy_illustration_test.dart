import 'package:aieco_share/lifebuoy_illustration.dart';
import 'package:aieco_share/lifebuoy_lightmesh_banner.dart';
import 'package:aieco_share/lightmesh.dart' show MeshMessage, MeshMessageBubble;
import 'package:aieco_share/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
  });

  for (final sharedPhone in <String?>[null, '22334455']) {
    testWidgets(
      'Exchange phone can be edited with existing contact $sharedPhone',
      (tester) async {
        await tester.pumpWidget(
          MaterialApp(
            home: LifebuoyHome(
              fetchPublicBoard: () async => {
                'posts': <Json>[],
                'items': <Json>[],
              },
            ),
          ),
        );
        await tester.pumpAndSettle();
        final dynamic state = tester.state(find.byType(LifebuoyHome));
        state.setState(() {
          state.home = <String, dynamic>{
            'account': <String, dynamic>{
              'id': 'me',
              'name': '街坊甲',
              'verified_whatsapp_phone': '+85291234567',
            },
            'exchanges': <Map<String, dynamic>>[
              {
                'id': 'trade',
                'owner_id': 'me',
                'proposer_id': 'other',
                'state': 'reserved',
                'owner_confirmed': 0,
                'proposer_confirmed': 0,
                'offered_title': '雨傘',
                'wanted_title': '故事書',
                'meeting': '公園',
                'my_contact': sharedPhone,
              },
            ],
          };
        });
        await tester.tap(find.text('交換').hitTestable());
        await tester.pumpAndSettle();
        await tester.tap(find.text('我的交換'));
        await tester.pumpAndSettle();

        final share = find.widgetWithText(
          OutlinedButton,
          sharedPhone == null ? '分享電話／WhatsApp' : '修改電話',
        );
        await tester.drag(
          find
              .descendant(
                of: find.byKey(const PageStorageKey('exchange-board')),
                matching: find.byType(Scrollable),
              )
              .first,
          const Offset(0, -360),
        );
        await tester.pumpAndSettle();
        await tester.tap(share);
        await tester.pumpAndSettle();
        await tester.binding.setSurfaceSize(const Size(360, 640));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        tester.platformDispatcher.textScaleFactorTestValue = 1.3;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        final field = find.byType(TextFormField);
        expect(
          tester.widget<TextFormField>(field).initialValue,
          sharedPhone ?? '+85291234567',
        );
        final result = ModalRoute.of(tester.element(field))!.popped;
        await tester.enterText(field, '123');
        await tester.pumpAndSettle();
        final description = find.text('只會分享給這項交換的對方。交換完成或取消後會清除。');
        final label = find.text('電話號碼');
        final help = find.text('清空號碼並儲存即可停止分享。');
        expect(
          tester.getBottomLeft(description).dy,
          lessThan(tester.getTopLeft(label).dy),
        );
        expect(
          tester.getBottomLeft(field).dy,
          lessThan(tester.getTopLeft(help).dy),
        );
        final save = find.widgetWithText(FilledButton, '儲存');
        await tester.tap(save);
        await tester.pumpAndSettle();
        expect(find.text('請輸入 8 至 15 位數字，可加國際區號'), findsOneWidget);
        await tester.enterText(field, '+852 9123 4567');
        await tester.tap(save);
        await tester.pump();
        await tester.pumpAndSettle();
        expect(await result, '+852 9123 4567');
        expect(find.byType(AlertDialog), findsNothing);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('Update location fills the service card action area', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 720);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: LifebuoyHome(
          fetchPublicBoard: () async => {'posts': <Json>[], 'items': <Json>[]},
        ),
      ),
    );
    await tester.pumpAndSettle();
    final dynamic state = tester.state(find.byType(LifebuoyHome));
    state.setState(() {
      state.home = <String, dynamic>{
        'account': {'id': 'me', 'name': '街坊甲', 'balance': 60},
        'services': <Json>[
          {
            'id': 'service',
            'title': '定位驗收',
            'payer_id': 'me',
            'provider_id': 'other',
            'state': 'pending',
            'minutes': 10,
            'my_location_saved': 1,
          },
        ],
      };
    });
    await tester.tap(find.text('時間銀行'));
    await tester.pumpAndSettle();

    final update = find.widgetWithText(OutlinedButton, '更新定位');
    final share = find.widgetWithText(OutlinedButton, '分享電話／WhatsApp');
    await tester.scrollUntilVisible(
      share,
      150,
      scrollable: find
          .descendant(
            of: find.byKey(const PageStorageKey('time-bank')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    final updateRect = tester.getRect(update);
    final shareRect = tester.getRect(share);
    expect(updateRect.left, closeTo(shareRect.left, 0.01));
    expect(updateRect.right, closeTo(shareRect.right, 0.01));
    expect(updateRect.bottom, lessThan(shareRect.top));
  });

  testWidgets('Blocking a listing author hides both types of listings', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const LifebuoyApp());
    await tester.pumpAndSettle();
    final dynamic state = tester.state(find.byType(LifebuoyHome));
    state.setState(() {
      state.error = null;
      state.home = <String, dynamic>{
        'posts': [
          <String, dynamic>{
            'id': 'post',
            'kind': 'free',
            'title': '借出雨傘',
            'area': '北區',
            'author': '街坊甲',
            'author_id': 'author',
            'community_id': 'hk-north',
          },
        ],
        'items': [
          <String, dynamic>{
            'id': 'item',
            'title': '交換故事書',
            'wanted': '桌遊',
            'area': '北區',
            'owner': '街坊甲',
            'owner_id': 'author',
            'community_id': 'hk-north',
          },
        ],
      };
    });
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byTooltip('貼文安全選項'),
      160,
      scrollable: find
          .descendant(
            of: find.byKey(const PageStorageKey('help-board')),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(find.byTooltip('貼文安全選項'));
    await tester.pumpAndSettle();
    expect(find.text('舉報貼文'), findsOneWidget);
    await tester.tap(find.text('封鎖用戶'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '封鎖'));
    await tester.pumpAndSettle();
    expect(find.text('借出雨傘'), findsNothing);

    await tester.tap(find.text('交換').hitTestable());
    await tester.pumpAndSettle();
    expect(find.text('交換故事書'), findsNothing);
    await tester.tap(find.byTooltip('內容安全'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('解除封鎖'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('關閉'));
    await tester.pumpAndSettle();
    expect(find.text('交換故事書'), findsOneWidget);
  });

  testWidgets('Each main tab displays its bundled art on a narrow phone', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 640);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const LifebuoyApp());
    await tester.pumpAndSettle();

    const tabScenes = {
      '社區互助': 'community',
      '時間銀行': 'time',
      '交換': 'exchange',
      '光網聊天': 'chat',
    };
    for (final MapEntry(:key, :value) in tabScenes.entries) {
      await tester.tap(
        find.descendant(
          of: find.byType(NavigationBar),
          matching: find.text(key),
        ),
      );
      await tester.pumpAndSettle();

      if (key == '社區互助') {
        const labels = ['全部', '找支援', '我能幫忙', '免費求助'];
        final filters = labels
            .map((label) => find.widgetWithText(OutlinedButton, label))
            .toList();
        final surfaces = filters
            .map(
              (filter) =>
                  find.descendant(of: filter, matching: find.byType(Material)),
            )
            .toList();

        void expectFilterLayout() {
          final buttons = surfaces.map(tester.getRect).toList();
          final search = tester.getRect(find.byType(TextField));
          expect(buttons.first.left, closeTo(search.left, 1));
          expect(buttons.last.right, closeTo(search.right, 1));
          for (var index = 0; index < buttons.length; index++) {
            final button = buttons[index];
            expect(button.height, 52);
            expect(button.top, closeTo(buttons.first.top, 1));
            if (index > 0) {
              expect(button.left - buttons[index - 1].right, closeTo(8, 1));
            }
          }
        }

        expectFilterLayout();
        for (final (index, filter) in filters.indexed) {
          await tester.tap(filter);
          await tester.pumpAndSettle();
          expect(
            tester.widget<Material>(surfaces[index]).color,
            Theme.of(tester.element(filter)).colorScheme.primary,
          );
        }
        tester.platformDispatcher.textScaleFactorTestValue = 1.4;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
        await tester.pumpAndSettle();
        expectFilterLayout();
        expect(tester.takeException(), isNull);
        tester.platformDispatcher.clearTextScaleFactorTestValue();
        await tester.pumpAndSettle();
      }

      final banner = find.byType(LifebuoyIllustration);
      if (key != '光網聊天') {
        expect(banner, findsOneWidget);
        expect(tester.widget<LifebuoyIllustration>(banner).scene, value);
        expect(tester.getSize(banner).width, greaterThan(250));
      }
      final asset = await tester.runAsync(
        () => rootBundle.load('assets/images/lifebuoy/$value.webp'),
      );
      expect(asset?.lengthInBytes, greaterThan(10000));
      expect(
        find.byType(TextField).hitTestable(),
        findsNWidgets(key == '光網聊天' ? 2 : 1),
      );
      expect(
        find.byType(LifebuoyLightMeshBanner),
        key == '社區互助' ? findsOneWidget : findsNothing,
      );
      if (key == '光網聊天') {
        final connection = find.text('連接光網');
        final interconnect = tester.getRect(connection);
        expect(find.text('LAN 聊天'), findsNothing);
        expect(find.widgetWithText(FilledButton, '公開房間'), findsNothing);
        expect(interconnect.right, lessThanOrEqualTo(320));
        expect(find.text('傳播頻道'), findsOneWidget);
        expect(find.text('傳送到 傳播頻道'), findsOneWidget);
        expect(connection.hitTestable(), findsOneWidget);

        final composer = find.byWidgetPredicate(
          (widget) =>
              widget is TextField && widget.decoration?.hintText == '傳送到 傳播頻道',
        );
        await tester.enterText(composer, '保留聊天室草稿');
        await tester.tap(find.text('交換').hitTestable());
        await tester.pumpAndSettle();
        await tester.tap(find.text('光網聊天').hitTestable());
        await tester.pumpAndSettle();
        expect(tester.widget<TextField>(composer).controller?.text, '保留聊天室草稿');
      }
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets(
    'Chat bubbles align incoming and outgoing text on opposite sides',
    (tester) async {
      MeshMessage message(String id, {required bool isMine}) => MeshMessage(
        id: id,
        roomId: 'room:main',
        roomName: '傳播頻道',
        senderId: id,
        senderName: isMine ? '我' : List.filled(60, '傳播光').join(),
        text: '你好',
        sentAt: DateTime(2026, 11, 21),
        isMine: isMine,
      );
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Align(
              alignment: Alignment.topLeft,
              child: SizedBox(
                width: 280,
                child: ListView(
                  children: [
                    MeshMessageBubble(
                      message: message('received', isMine: false),
                    ),
                    MeshMessageBubble(message: message('sent', isMine: true)),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      final received = find.byKey(
        const ValueKey('selectable-message-received'),
      );
      final sent = find.byKey(const ValueKey('selectable-message-sent'));
      expect(tester.getTopLeft(received).dx, lessThan(30));
      expect(tester.getTopRight(sent).dx, greaterThan(250));
      expect(tester.widget<SelectableText>(sent).style?.color, Colors.white);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('Login art and account controls fit on a narrow phone', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 640);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const LifebuoyApp());
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('登入或註冊'));
    await tester.pumpAndSettle();

    final banner = find.byWidgetPredicate(
      (widget) => widget is LifebuoyIllustration && widget.scene == 'login',
    );
    expect(tester.getSize(banner), const Size(272, 153));
    final asset = await tester.runAsync(
      () => rootBundle.load('assets/images/lifebuoy/login.webp'),
    );
    expect(asset?.lengthInBytes, greaterThan(10000));
    expect(find.byType(TextFormField).hitTestable(), findsNWidgets(2));
    final login = find.widgetWithText(FilledButton, '登入');
    final createAccount = find.widgetWithText(TextButton, '建立帳號');
    final terms = find.byType(CheckboxListTile);
    expect(login.hitTestable(), findsOneWidget);
    expect(tester.widget<CheckboxListTile>(terms).value, isTrue);
    expect(
      tester.getRect(createAccount).top - tester.getRect(login).bottom,
      greaterThanOrEqualTo(20),
    );

    await tester.scrollUntilVisible(
      createAccount,
      180,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.tap(createAccount);
    await tester.pumpAndSettle();
    expect(banner, findsOneWidget);
    expect(find.text('香港地區（必選）'), findsOneWidget);
    final register = find.widgetWithText(FilledButton, '註冊');
    final fields = find.byType(TextFormField);
    expect(fields, findsNWidgets(5));
    expect(find.text('確認密碼'), findsOneWidget);
    final password = find.widgetWithText(TextFormField, '密碼');
    final confirmation = find.widgetWithText(TextFormField, '確認密碼');
    await tester.ensureVisible(password);
    await tester.enterText(password, 'passphrase-one');
    await tester.ensureVisible(confirmation);
    await tester.enterText(confirmation, 'passphrase-two');
    await tester.ensureVisible(register);
    await tester.pumpAndSettle();
    expect(register.hitTestable(), findsOneWidget);
    await tester.tap(register);
    await tester.pumpAndSettle();
    expect(find.text('兩次輸入的密碼不一致'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  const storeUrls = {
    TargetPlatform.android:
        'https://play.google.com/store/apps/details?id=aieco.light.mesh',
    TargetPlatform.iOS:
        'https://apps.apple.com/us/app/%E5%82%B3%E6%92%AD%E5%85%89-lightmesh/id6781610489',
  };
  for (final MapEntry(key: platform, value: url) in storeUrls.entries) {
    testWidgets('LightMesh banner opens the store for ${platform.name}', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      final phoneWidth = platform == TargetPlatform.android ? 320.0 : 430.0;
      tester.view.physicalSize = Size(phoneWidth, 640);
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      const channel = MethodChannel('plugins.flutter.io/url_launcher');
      final messenger =
          TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
      final requests = <MethodCall>[];
      messenger.setMockMethodCallHandler(channel, (call) async {
        requests.add(call);
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(channel, null));

      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(platform: platform),
          home: const Scaffold(body: LifebuoyLightMeshBanner()),
        ),
      );
      expect(find.text('下載傳播光 APP'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      expect(find.byType(OutlinedButton), findsNothing);
      final banner = tester.getRect(find.byType(LifebuoyLightMeshBanner));
      expect(banner.size, Size(phoneWidth, 120));
      final artwork = tester.widget<Image>(find.byType(Image));
      expect(artwork.fit, BoxFit.fitHeight);
      expect(artwork.alignment, Alignment.centerRight);
      final title = tester.getRect(find.text('下載傳播光 APP'));
      expect(title.right, lessThan(banner.left + banner.width * 0.56));
      await tester.tapAt(Offset(banner.right - 20, banner.bottom - 12));
      await tester.pumpAndSettle();

      expect(requests, hasLength(1));
      expect(requests.single.method, 'launch');
      expect(requests.single.arguments['url'], url);
      expect(requests.single.arguments['useWebView'], isFalse);
      expect(tester.takeException(), isNull);
    });
  }
}
