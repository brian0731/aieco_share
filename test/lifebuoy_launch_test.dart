import 'dart:io';

import 'package:aieco_share/main.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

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
