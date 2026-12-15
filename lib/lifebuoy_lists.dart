part of 'main.dart';

enum _TimeTab { services, entries, members }

const _postKinds = {
  'all': '全部',
  'request': '找支援',
  'offer': '我能幫忙',
  'free': '免費求助',
};

String _signedMinutes(Object? value, {required bool credit}) =>
    '${credit ? '+' : '−'}$value 分鐘';

class _Amount extends StatelessWidget {
  const _Amount(this.text, {required this.credit});

  final String text;
  final bool credit;

  @override
  Widget build(BuildContext context) => Text(
    text,
    style: Theme.of(context).textTheme.titleSmall?.copyWith(
      color: credit ? const Color(0xff006451) : const Color(0xff96382c),
      fontWeight: FontWeight.w700,
    ),
  );
}

class _ListCard extends StatelessWidget {
  const _ListCard({
    required this.icon,
    required this.title,
    this.label,
    this.details,
    this.action,
    this.menu,
    this.tone,
  });

  final IconData icon;
  final String title;
  final String? label;
  final Widget? details;
  final Widget? action;
  final Widget? menu;
  final Color? tone;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = theme.colorScheme;
    final accent = tone ?? colors.primary;
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      elevation: 0,
      color: colors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: colors.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: accent.withValues(alpha: 0.10),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: SizedBox(
                    width: 42,
                    height: 42,
                    child: Icon(icon, size: 21, color: accent),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (label != null)
                        Text(
                          label!,
                          style: theme.textTheme.labelMedium?.copyWith(
                            color: accent,
                          ),
                        ),
                      Text(
                        title,
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      if (details != null) ...[
                        const SizedBox(height: 5),
                        details!,
                      ],
                    ],
                  ),
                ),
                ?menu,
              ],
            ),
            if (action != null) ...[
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 10),
                child: Divider(height: 1),
              ),
              SizedBox(width: double.infinity, child: action!),
            ],
          ],
        ),
      ),
    );
  }
}

class _CardActions extends StatelessWidget {
  const _CardActions({this.secondary, this.primary});

  final Widget? secondary;
  final Widget? primary;

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      if (secondary == null || primary == null) {
        return SizedBox(width: double.infinity, child: (primary ?? secondary)!);
      }
      if (constraints.maxWidth < 300 ||
          MediaQuery.textScalerOf(context).scale(14) > 20) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [primary!, const SizedBox(height: 8), secondary!],
        );
      }
      return Row(
        children: [
          Expanded(child: secondary!),
          const SizedBox(width: 8),
          Expanded(child: primary!),
        ],
      );
    },
  );
}

extension _LifebuoyLists on _LifebuoyHomeState {
  Widget listPage(String key, List<Widget> children) => RefreshIndicator(
    onRefresh: () => run(refresh),
    child: ListView(
      key: PageStorageKey(key),
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 24),
      children: children,
    ),
  );

  Widget sectionTitle(String title) => Padding(
    padding: const EdgeInsets.only(bottom: 8),
    child: Text(
      title,
      style: Theme.of(
        context,
      ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
    ),
  );

  Widget emptyList(IconData icon, String message) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 24),
    child: Column(
      children: [
        Icon(icon, color: Theme.of(context).colorScheme.primary),
        const SizedBox(height: 8),
        Text(message, textAlign: TextAlign.center),
      ],
    ),
  );

  Widget publicBoardStatus() {
    if (boardUnavailable) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 12),
        child: Column(
          children: [
            Text(home == null ? '暫時未能載入社區內容' : '暫時未能更新，正顯示上次載入的內容'),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: () => run(refresh),
              icon: const Icon(Icons.refresh),
              label: const Text('重試'),
            ),
          ],
        ),
      );
    }
    return home == null && boardLoading
        ? emptyList(Icons.cloud_download_outlined, '正在載入社區內容…')
        : const SizedBox.shrink();
  }

  String? hongKongDateTime(Object? value) {
    final date = exchangeHongKongTime(value);
    return formatHongKongDateTime(date);
  }

  String? formatHongKongDateTime(DateTime? date) {
    if (date == null) return null;
    final locale = MaterialLocalizations.of(context);
    final time = locale.formatTimeOfDay(
      TimeOfDay.fromDateTime(date),
      alwaysUse24HourFormat: true,
    );
    return '${locale.formatShortDate(date)} $time';
  }

  bool matchesPost(String query, Json post) => matchesLifebuoySearch(query, [
    post['title'],
    _districtArea(post),
    post['author'],
    _postKinds[post['kind']],
  ]);

  Widget feed() {
    final query = postSearch.text;
    final colors = Theme.of(context).colorScheme;
    final filtered = list('posts')
        .where((post) => postFilter == 'all' || post['kind'] == postFilter)
        .where((post) => matchesPost(query, post))
        .toList();
    final posts = orderHelpPosts(filtered, account?['id'] as String?);
    return listPage('help-board', [
      const LifebuoyIllustration(scene: 'community', color: Color(0xffdce9dc)),
      const SizedBox(height: 10),
      Row(
        children: [
          Expanded(child: sectionTitle('最新貼文')),
          FilledButton.icon(
            onPressed: busy
                ? null
                : account == null
                ? signin
                : showPostComposer,
            icon: Icon(account == null ? Icons.login : Icons.add),
            label: Text(
              account == null
                  ? '登入刊登'
                  : draft == null
                  ? '刊登'
                  : '重送草稿',
            ),
          ),
        ],
      ),
      const SizedBox(height: 8),
      LifebuoySearchField(
        controller: postSearch,
        label: '搜尋服務、地區或發佈者',
        onChanged: updateSearch,
      ),
      const SizedBox(height: 10),
      Row(
        children: [
          for (final (index, entry) in _postKinds.entries.indexed) ...[
            if (index > 0) const SizedBox(width: 8),
            Expanded(
              child: SizedBox(
                height: 52,
                child: Semantics(
                  selected: postFilter == entry.key,
                  child: OutlinedButton(
                    onPressed: () => selectPostFilter(entry.key),
                    style: OutlinedButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 3),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      backgroundColor: postFilter == entry.key
                          ? colors.primary
                          : colors.surface,
                      foregroundColor: postFilter == entry.key
                          ? colors.onPrimary
                          : colors.onSurface,
                      side: BorderSide(
                        color: postFilter == entry.key
                            ? colors.primary
                            : colors.outlineVariant,
                      ),
                      textStyle: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    child: FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(entry.value, maxLines: 1),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
      const SizedBox(height: 12),
      const LifebuoyLightMeshBanner(),
      const SizedBox(height: 12),
      if (home case {'fetchedAt': final String date})
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Text(
            '更新於 ${hongKongDateTime(date) ?? '日期未提供'}',
            style: Theme.of(context).textTheme.labelSmall,
          ),
        ),
      if (account == null) publicBoardStatus(),
      if (posts.isEmpty && !busy && home != null)
        emptyList(
          Icons.forum_outlined,
          query.trim().isEmpty ? '目前沒有這類貼文' : '找不到符合條件的貼文',
        ),
      for (final post in posts) postCard(post),
    ]);
  }

  Future<void> showPostComposer() async {
    var submitting = false;
    String? sheetError;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (sheet) => StatefulBuilder(
        builder: (sheet, updateSheet) {
          Future<void> submit() async {
            if (submitting) return;
            updateSheet(() => submitting = true);
            await run(publish);
            if (!sheet.mounted) return;
            if (error == null) {
              Navigator.of(sheet).pop();
            } else {
              updateSheet(() {
                sheetError = error;
                submitting = false;
              });
            }
          }

          return SingleChildScrollView(
            padding: EdgeInsets.fromLTRB(
              20,
              0,
              20,
              20 + MediaQuery.viewInsetsOf(sheet).bottom,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              mainAxisSize: MainAxisSize.min,
              children: [
                sectionTitle(draft == null ? '刊登貼文' : '待重送草稿'),
                DropdownButtonFormField<String>(
                  key: ValueKey(kind),
                  initialValue: kind,
                  decoration: const InputDecoration(labelText: '刊登類別'),
                  items: [
                    for (final key in ['request', 'offer', 'free'])
                      DropdownMenuItem(
                        value: key,
                        child: Text(_postKinds[key]!),
                      ),
                  ],
                  onChanged: draft != null || submitting
                      ? null
                      : (value) {
                          updateSheet(() => kind = value!);
                        },
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: title,
                  readOnly: draft != null || submitting,
                  maxLength: 120,
                  decoration: const InputDecoration(labelText: '標題'),
                ),
                TextField(
                  controller: area,
                  readOnly: draft != null || submitting,
                  maxLength: 80,
                  decoration: const InputDecoration(labelText: '大致區域'),
                ),
                if (kind != 'free')
                  TextField(
                    controller: duration,
                    readOnly: draft != null || submitting,
                    keyboardType: TextInputType.number,
                    decoration: InputDecoration(
                      labelText: kind == 'request' ? '支出分鐘' : '收取分鐘',
                    ),
                  ),
                if (sheetError != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      sheetError!,
                      style: TextStyle(
                        color: Theme.of(sheet).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: submitting ? null : submit,
                  child: Text(draft == null ? '發布貼文' : '重送草稿'),
                ),
                if (draft != null)
                  TextButton(
                    onPressed: submitting
                        ? null
                        : () async {
                            await run(discardDraft);
                            if (sheet.mounted) {
                              updateSheet(() => sheetError = error);
                            }
                          },
                    child: const Text('放棄草稿'),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget postCard(Json post) {
    final type = post['kind'];
    final isRequest = type == 'request';
    final free = type == 'free';
    final mine = account?['id'] == post['author_id'];
    final withdrawn = post['withdrawn'] == 1 || post['withdrawn'] == true;
    final matched = post['matched'] == 1 || post['matched'] == true;
    final earns = mine ? !isRequest : isRequest;
    return _ListCard(
      icon: free
          ? Icons.favorite_outline
          : isRequest
          ? Icons.support_agent_outlined
          : Icons.volunteer_activism_outlined,
      tone: free ? const Color(0xff705923) : null,
      label:
          '${_postKinds[type] ?? '社區貼文'}${withdrawn
              ? ' · 已下架'
              : matched
              ? ' · 已配對'
              : mine
              ? ' · 我的貼文'
              : ''}',
      title: post['title'].toString(),
      menu: mine || withdrawn ? null : listingSafetyMenu(post, item: false),
      details: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${_districtArea(post)} · ${post['author']}'),
          if (formatHongKongDateTime(legacyHongKongClock(post['created_at']))
              case final String postedAt)
            Text('刊登時間 · $postedAt'),
          const SizedBox(height: 4),
          if (withdrawn)
            const Text('此刊登已下架')
          else if (free)
            const Text('免費')
          else
            _Amount(
              '${earns ? '提供協助可收取' : '獲得支援需支付'} ${post['minutes']} 分鐘',
              credit: earns,
            ),
        ],
      ),
      action: withdrawn || mine || matched
          ? null
          : FilledButton.tonalIcon(
              onPressed: busy
                  ? null
                  : account == null
                  ? signin
                  : () => run(() => joinTimeBank(post)),
              icon: const Icon(Icons.add_task_outlined, size: 18),
              label: Text(isRequest || free ? '提供協助' : '請求支援'),
            ),
    );
  }

  Future<void> joinTimeBank(Json post) async {
    final location = post['kind'] == 'free' ? null : await timeBankLocation();
    if (!mounted) return;
    await mutate('posts/${post['id']}/match', {
      'minutes': post['minutes'],
      'community_id': post['community_id'],
      'location': ?location,
    });
    if (!mounted) return;
    openTimeBankServices();
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(const SnackBar(content: Text('已加入我的服務')));
  }

  List<Widget> memberDirectory() => [
    DropdownButtonFormField<String>(
      initialValue: memberDistrict,
      isExpanded: true,
      menuMaxHeight: 360,
      decoration: const InputDecoration(
        labelText: '地區',
        prefixIcon: Icon(Icons.location_on_outlined),
        isDense: true,
      ),
      items: [
        const DropdownMenuItem(value: 'all', child: Text('全港 18 區')),
        for (final entry in _districtNames.entries)
          DropdownMenuItem(value: entry.key, child: Text(entry.value)),
      ],
      onChanged: (value) {
        if (value == null || value == memberDistrict) return;
        memberDistrict = value;
        resetMemberDirectory();
      },
    ),
    const SizedBox(height: 8),
    LifebuoySearchField(
      controller: memberSearch,
      label: '搜尋成員姓名',
      maxLength: 100,
      onChanged: () => resetMemberDirectory(debounce: true),
    ),
    const SizedBox(height: 8),
    if (memberResults.isEmpty && !memberLoading && !memberLoadFailed)
      emptyList(Icons.people_outline, '找不到符合的成員'),
    for (final member in memberResults)
      ListTile(
        leading: const Icon(Icons.person_outline),
        title: Text(member['name'].toString()),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [Text(member['district'].toString()), memberRating(member)],
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: busy ? null : () => run(() => showReputation(member)),
      ),
    if (memberLoading)
      const Padding(
        padding: EdgeInsets.all(14),
        child: Center(child: CircularProgressIndicator()),
      )
    else if (memberLoadFailed || memberHasMore)
      OutlinedButton(
        onPressed: () => fetchMembers(memberRequest),
        child: Text(memberLoadFailed ? '未能載入成員，按此重試' : '載入更多成員'),
      ),
  ];

  Widget timeBank() {
    final signedIn = account != null;
    final theme = Theme.of(context);
    final balance = account?['balance'];
    final remaining = account?['opening_credit_remaining'] as int?;
    const panelText = Color(0xff123c34);
    final query = timeSearch.text;
    final searching = query.trim().isNotEmpty;
    final publicServices = signedIn
        ? const <Json>[]
        : list('posts')
              .where(
                (post) => post['kind'] != 'free' && matchesPost(query, post),
              )
              .toList();
    final matchingServices = list('services')
        .where(
          (service) => matchesLifebuoySearch(query, [
            service['title'],
            service['area'],
            service['payer_name'],
            service['provider_name'],
          ]),
        )
        .toList();
    final activeServices = orderServicesByUpdate(
      matchingServices.where(serviceIsActive),
    );
    final history = orderServicesByUpdate(
      matchingServices.where((service) => !serviceIsActive(service)),
    );
    final entries = list('entries')
        .where(
          (entry) =>
              matchesLifebuoySearch(query, [entry['title'], entryLabel(entry)]),
        )
        .toList();
    return listPage('time-bank', [
      LifebuoyIllustration(
        scene: 'time',
        color: const Color(0xffe0eee1),
        height: 120,
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Row(
                children: [
                  Icon(Icons.schedule, color: panelText, size: 20),
                  const SizedBox(width: 8),
                  Text(
                    signedIn ? '可用時間' : '免費起始額度',
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: panelText,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                '${signedIn ? balance : 60} 分鐘',
                style: theme.textTheme.headlineMedium?.copyWith(
                  color: panelText,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (signedIn && balance == 0)
                Text('目前沒有可支出的時間', style: TextStyle(color: panelText)),
            ],
          ),
        ),
      ),
      const SizedBox(height: 12),
      Wrap(
        spacing: 16,
        runSpacing: 4,
        children: const [
          _Amount('+ 提供協助', credit: true),
          _Amount('− 獲得支援', credit: false),
        ],
      ),
      const SizedBox(height: 8),
      if (!signedIn)
        const Text('註冊即有免費 60 分鐘。每次完成協助，從收入扣最多 5 分鐘補時。')
      else if (remaining != null)
        Text(
          remaining == 0
              ? '起始額度已補滿'
              : '已補時 ${60 - remaining}／60 分鐘 · 每次協助扣最多 5 分鐘',
        ),
      const SizedBox(height: 16),
      if (!signedIn) ...[
        OutlinedButton.icon(
          onPressed: busy ? null : signin,
          icon: const Icon(Icons.login),
          label: const Text('登入查看時間銀行'),
        ),
        const SizedBox(height: 14),
      ] else ...[
        SizedBox(
          width: double.infinity,
          child: SegmentedButton<_TimeTab>(
            showSelectedIcon: false,
            segments: const [
              ButtonSegment(value: _TimeTab.services, label: Text('我的服務')),
              ButtonSegment(value: _TimeTab.entries, label: Text('收支明細')),
              ButtonSegment(value: _TimeTab.members, label: Text('成員')),
            ],
            selected: {timeTab},
            onSelectionChanged: (value) => selectTimeTab(value.single),
          ),
        ),
        const SizedBox(height: 14),
      ],
      if (!signedIn || timeTab != _TimeTab.members)
        LifebuoySearchField(
          controller: timeSearch,
          label: !signedIn
              ? '搜尋公開服務'
              : switch (timeTab) {
                  _TimeTab.services => '搜尋我的服務',
                  _TimeTab.entries => '搜尋收支明細',
                  _TimeTab.members => '搜尋成員',
                },
          onChanged: updateSearch,
        ),
      const SizedBox(height: 12),
      if (!signedIn) ...[
        publicBoardStatus(),
        if (publicServices.isEmpty && !busy && home != null)
          emptyList(
            Icons.assignment_outlined,
            searching ? '找不到符合的服務' : '暫無公開服務',
          ),
        for (final post in publicServices) postCard(post),
      ] else ...[
        ...switch (timeTab) {
          _TimeTab.services => [
            if (matchingServices.isEmpty)
              emptyList(
                Icons.assignment_outlined,
                searching ? '找不到符合的服務' : '暫無已配對服務',
              ),
            if (activeServices.isNotEmpty) sectionTitle('進行中'),
            for (final service in activeServices) serviceCard(service),
            if (history.isNotEmpty) sectionTitle('服務紀錄'),
            for (final service in history) serviceCard(service),
          ],
          _TimeTab.entries => [
            if (entries.isEmpty)
              emptyList(
                Icons.receipt_long_outlined,
                searching ? '找不到符合的收支明細' : '暫無入帳紀錄',
              ),
            for (final entry in entries) entryCard(entry),
          ],
          _TimeTab.members => memberDirectory(),
        },
      ],
    ]);
  }

  String entryLabel(Json entry) => switch (entry['kind']) {
    'opening_credit' => '免費起始額度',
    'opening_credit_repayment' => '補時 · 補回起始額度',
    'opening_credit_repayment_reversal' => '退回補時',
    'reversal' => '帳目更正',
    _ => (entry['delta'] as int) > 0 ? '服務收入' : '服務支出',
  };

  Widget entryCard(Json entry) {
    final delta = entry['delta'] as int;
    final credit = delta > 0;
    final label = entryLabel(entry);
    final title = entry['title'] as String?;
    return _ListCard(
      icon: credit ? Icons.south_west : Icons.north_east,
      label: title == null ? null : label,
      title: title ?? label,
      details: Text(
        (entry['kind'] == 'opening_credit'
                ? hongKongDateTime(entry['created_at'])
                : formatHongKongDateTime(
                    legacyHongKongClock(entry['created_at']),
                  )) ??
            '日期未提供',
      ),
      action: _Amount(
        _signedMinutes(delta.abs(), credit: credit),
        credit: credit,
      ),
    );
  }

  bool serviceIsActive(Json service) =>
      service['state'] == 'agreement' || service['state'] == 'pending';

  Future<Json> timeBankLocation() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw const FormatException('請開啟手機定位服務後再試。');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission != LocationPermission.whileInUse &&
        permission != LocationPermission.always) {
      throw const FormatException('請在手機設定允許社區救生圈使用定位後再試。');
    }

    final Position position;
    final requestStartedAt = DateTime.now();
    try {
      position =
          await Geolocator.getPositionStream(
                locationSettings: const LocationSettings(
                  accuracy: LocationAccuracy.bestForNavigation,
                  distanceFilter: 0,
                  timeLimit: Duration(seconds: 30),
                ),
              )
              .where((position) {
                final age = DateTime.now().difference(position.timestamp);
                return position.isMocked ||
                    (position.accuracy > 0 &&
                        position.accuracy <= 20 &&
                        !age.isNegative &&
                        age <= const Duration(seconds: 15) &&
                        !position.timestamp.isBefore(
                          requestStartedAt.subtract(const Duration(seconds: 2)),
                        ));
              })
              .timeout(const Duration(seconds: 30))
              .first;
    } on TimeoutException {
      throw const FormatException('暫時未能取得清晰定位。請開啟精確定位、移到戶外或窗邊，等定位穩定後再試。');
    }
    if (position.isMocked) {
      throw const FormatException('請關閉模擬定位後再試。');
    }
    return {
      'latitude': position.latitude,
      'longitude': position.longitude,
      'accuracy': position.accuracy,
      'captured_at': position.timestamp.millisecondsSinceEpoch,
    };
  }

  Future<void> submitServiceAction(
    Json service,
    String action, {
    required bool free,
  }) async {
    final data = <String, dynamic>{'minutes': service['minutes']};
    final saved =
        service['my_location_saved'] == true ||
        service['my_location_saved'] == 1;
    if (!free && (!saved || action == 'location')) {
      data['location'] = await timeBankLocation();
    }
    if (!mounted) return;
    await mutate('services/${service['id']}/$action', data);
  }

  Widget serviceCard(Json service) {
    final payer = service['payer_id'] == account?['id'];
    final free = service['post_kind'] == 'free' || service['minutes'] == null;
    final side = payer ? 'payer' : 'provider';
    final state = service['state'];
    final step = state == 'agreement' ? 'agreed' : 'confirmed';
    final mine =
        service['${side}_$step'] == 1 || service['${side}_$step'] == true;
    final pending = serviceIsActive(service);
    final locationSaved =
        service['my_location_saved'] == true ||
        service['my_location_saved'] == 1;
    final needsLocation = pending && !free && !locationSaved;
    final action = switch (state) {
      _ when needsLocation && (state == 'pending' || mine) => 'location',
      'agreement' when !mine => 'agree',
      'pending' when !mine => 'confirm',
      _ => null,
    };
    final status = switch (state) {
      'agreement' => mine ? '等對方接受配對' : '待你接受配對',
      'pending' => mine ? '等對方確認完成' : '服務進行中',
      'settled' => free ? '已完成' : '已入帳',
      'reversed' => '已更正',
      _ => '已取消',
    };
    final amount = free
        ? '免費 · 不涉及時間'
        : _signedMinutes(service['minutes'], credit: !payer);
    final partner = service[payer ? 'provider_name' : 'payer_name'] as String?;
    return _ListCard(
      icon: payer ? Icons.north_east : Icons.south_west,
      label:
          '${free
              ? '免費求助'
              : payer
              ? '找支援'
              : '提供協助'} · $status',
      title: service['title'].toString(),
      details: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (partner != null && partner.isNotEmpty) Text('對方 · $partner'),
          Text(
            '更新時間 · ${hongKongDateTime(service['updated_at'] ?? service['completed_at']) ?? '日期未提供'}',
          ),
          if (service['completed_at'] != null)
            Text(
              '交易時間 · ${hongKongDateTime(service['completed_at']) ?? '日期未提供'}',
            )
          else if (pending)
            Text(free ? '完成時間 · 完成後顯示' : '交易時間 · 入帳後顯示')
          else if (state == 'cancelled')
            Text(free ? '完成時間 · 未完成' : '交易時間 · 未入帳')
          else
            const Text('交易時間 · 日期未提供'),
          if (state == 'cancelled' || state == 'reversed')
            Text(free ? amount : '原定 $amount')
          else
            _Amount(pending && !free ? '預計 $amount' : amount, credit: !payer),
          if (state == 'pending' && free) const Text('雙方確認後完成服務，不會增減時間'),
          if (pending && !free)
            Text(
              locationSaved ? '已儲存你的定位。確認完成時會比對雙方距離。' : '請先補交定位，供確認完成時比對距離。',
            ),
          if (pending) ...[
            const SizedBox(height: 8),
            Text(
              service['my_contact'] == null
                  ? '你尚未分享聯絡電話'
                  : '你的聯絡電話 · ${service['my_contact']}',
            ),
            SelectableText(
              service['partner_contact'] == null
                  ? '對方尚未分享聯絡電話'
                  : '對方電話 · ${service['partner_contact']}',
            ),
          ],
        ],
      ),
      action: state == 'cancelled'
          ? null
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (pending)
                  _CardActions(
                    secondary: OutlinedButton(
                      onPressed: busy ? null : () => cancelService(service),
                      child: const Text('取消服務'),
                    ),
                    primary: action == null
                        ? null
                        : FilledButton(
                            onPressed: busy
                                ? null
                                : () => run(
                                    () => submitServiceAction(
                                      service,
                                      action,
                                      free: free,
                                    ),
                                  ),
                            child: Text(switch (action) {
                              'confirm' => '確認完成',
                              'location' => '補交定位',
                              _ => '接受配對',
                            }),
                          ),
                  ),
                if (pending) ...[
                  const SizedBox(height: 8),
                  if (!free && locationSaved) ...[
                    SizedBox(
                      width: double.infinity,
                      child: OutlinedButton.icon(
                        onPressed: busy
                            ? null
                            : () => run(
                                () => submitServiceAction(
                                  service,
                                  'location',
                                  free: false,
                                ),
                              ),
                        icon: const Icon(Icons.my_location, size: 18),
                        label: const Text('更新定位'),
                      ),
                    ),
                    const SizedBox(height: 8),
                  ],
                  contactActions(service, resource: 'services'),
                ],
                tradeActions('services', service),
              ],
            ),
    );
  }

  Widget contactActions(Json trade, {required String resource}) {
    final partner = trade['partner_contact'];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        OutlinedButton.icon(
          onPressed: busy
              ? null
              : () => editServiceContact(trade, resource: resource),
          icon: const Icon(Icons.contact_phone_outlined, size: 18),
          label: Text(trade['my_contact'] == null ? '分享電話／WhatsApp' : '修改電話'),
        ),
        if (partner is String && partner.isNotEmpty) ...[
          const SizedBox(height: 8),
          _CardActions(
            secondary: OutlinedButton.icon(
              onPressed: busy
                  ? null
                  : () => openServiceContact(partner, whatsapp: false),
              icon: const Icon(Icons.phone_outlined, size: 18),
              label: const Text('致電'),
            ),
            primary: OutlinedButton.icon(
              onPressed: busy
                  ? null
                  : () => openServiceContact(partner, whatsapp: true),
              icon: const Icon(Icons.chat_outlined, size: 18),
              label: const Text('WhatsApp'),
            ),
          ),
        ],
      ],
    );
  }

  Future<void> editServiceContact(
    Json service, {
    String resource = 'services',
  }) async {
    final form = GlobalKey<FormState>();
    final initialPhone =
        service['my_contact'] as String? ??
        account?['verified_whatsapp_phone'] as String? ??
        '';
    var phone = '';
    final value = await showDialog<String>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('分享電話／WhatsApp'),
        scrollable: true,
        content: Form(
          key: form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                resource == 'exchanges'
                    ? '只會分享給這項交換的對方。交換完成或取消後會清除。'
                    : '只會分享給這項服務的對方。服務結束或取消後會清除。',
              ),
              const SizedBox(height: 20),
              TextFormField(
                initialValue: initialPhone,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(
                  labelText: '電話號碼',
                  hintText: '香港號碼或 +852 國際格式',
                ),
                validator: (text) {
                  final number = (text ?? '').trim().replaceAll(
                    RegExp(r'[\s()-]'),
                    '',
                  );
                  return number.isEmpty ||
                          RegExp(r'^\+?[0-9]{8,15}$').hasMatch(number)
                      ? null
                      : '請輸入 8 至 15 位數字，可加國際區號';
                },
                onSaved: (text) => phone = text?.trim() ?? '',
              ),
              const SizedBox(height: 12),
              const Text('清空號碼並儲存即可停止分享。'),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () {
              final fields = form.currentState;
              if (fields == null || !fields.validate()) return;
              fields.save();
              Navigator.pop(dialog, phone);
            },
            child: const Text('儲存'),
          ),
        ],
      ),
    );
    if (value == null || !mounted) return;
    await run(
      () => mutate('$resource/${service['id']}/contact', {'phone': value}),
    );
  }

  Future<void> openServiceContact(
    String phone, {
    required bool whatsapp,
  }) async {
    final digits = phone.replaceAll(RegExp(r'[^0-9]'), '');
    final international = digits.length == 8 && !phone.startsWith('+')
        ? '852$digits'
        : digits;
    final uri = whatsapp
        ? Uri.https('wa.me', '/$international')
        : Uri(scheme: 'tel', path: phone);
    try {
      if (await launchUrl(uri, mode: LaunchMode.externalApplication)) return;
    } on Exception {
      // The device may not have a handler for the requested action.
    }
    if (mounted) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('未能開啟聯絡方式，請複製電話號碼。')));
    }
  }

  Future<void> cancelService(Json service) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialog) => AlertDialog(
        title: const Text('取消這項服務？'),
        content: const Text('配對會結束，雙方都不會入帳。原刊登會重新開放，聯絡資料會清除。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialog),
            child: const Text('返回'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(dialog, true),
            child: const Text('取消服務'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await run(() async {
      await mutate('services/${service['id']}/cancel', {});
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('服務已取消，沒有時數入帳')));
      }
    });
  }
}
