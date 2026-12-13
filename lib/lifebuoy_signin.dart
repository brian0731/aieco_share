part of 'main.dart';

class _WhatsAppResendLimit extends FormatException {
  _WhatsAppResendLimit(this.seconds, this.remaining)
    : super(remaining == 0 ? '此電話號碼已達發送上限。' : '請等候倒數完成後再發送。');

  final int seconds;
  final int remaining;
}

class _AccountPage extends StatefulWidget {
  const _AccountPage({required this.api, this.biometricLogin});

  final Future<Json> Function(String path, [Json? data]) api;
  final Future<String?> Function()? biometricLogin;

  @override
  State<_AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<_AccountPage> {
  final form = GlobalKey<FormState>();
  final username = TextEditingController();
  final password = TextEditingController();
  final confirmation = TextEditingController();
  final name = TextEditingController();
  final phone = TextEditingController();
  final verificationCode = TextEditingController();
  String? challengeId;
  String? codePhone;
  Timer? resendTimer;
  String? resendPhone;
  DateTime? resendAt;
  bool reachedSendLimit = false;
  bool registering = false;
  bool obscurePassword = true;
  bool busy = false;
  bool acceptedTerms = true;
  String? districtId;
  String? error;
  String? sendError;

  @override
  void dispose() {
    resendTimer?.cancel();
    username.dispose();
    password.dispose();
    confirmation.dispose();
    name.dispose();
    phone.dispose();
    verificationCode.dispose();
    super.dispose();
  }

  String normalizedPhone() {
    final value = phone.text.replaceAll(RegExp(r'[\s()-]'), '');
    return RegExp(r'^\d{8}$').hasMatch(value) ? '+852$value' : value;
  }

  int get resendWait {
    final deadline = resendAt;
    if (deadline == null || resendPhone != normalizedPhone()) return 0;
    return max(
      0,
      (deadline.difference(DateTime.now()).inMilliseconds / 1000).ceil(),
    );
  }

  void startResendTimer(String number, int seconds, int? remaining) {
    resendTimer?.cancel();
    resendPhone = number;
    reachedSendLimit = remaining == 0;
    final deadline = DateTime.now().add(Duration(seconds: seconds));
    resendAt = deadline;
    resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!DateTime.now().isBefore(deadline)) timer.cancel();
      if (mounted && registering) setState(() {});
    });
  }

  Future<void> sendCode() async {
    if (busy || resendWait > 0) return;
    final value = normalizedPhone();
    if (!RegExp(r'^\+[1-9]\d{7,14}$').hasMatch(value)) {
      setState(() => sendError = '請輸入 WhatsApp 電話號碼，香港號碼可輸入 8 位數字。');
      return;
    }
    setState(() {
      busy = true;
      error = null;
      sendError = null;
    });
    try {
      final result = await widget.api('auth/whatsapp-code', {'phone': value});
      if (mounted) {
        setState(() {
          challengeId = result['challenge_id'] as String;
          codePhone = value;
          verificationCode.clear();
          startResendTimer(
            value,
            result['retry_after_seconds'] as int? ?? 120,
            result['sends_remaining'] as int?,
          );
        });
      }
    } catch (problem) {
      if (mounted) {
        setState(() {
          if (problem is _WhatsAppResendLimit) {
            startResendTimer(value, problem.seconds, problem.remaining);
          }
          sendError = problem is FormatException
              ? problem.message
              : '未能發送驗證碼，請稍後再試';
        });
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> unlock() async {
    if (!acceptedTerms) {
      setState(() => error = '請先閱讀並同意使用條款及社群守則。');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final token = await widget.biometricLogin!();
      if (mounted && token != null) Navigator.pop(context, token);
    } on FormatException catch (problem) {
      if (mounted) setState(() => error = problem.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> submit() async {
    if (busy || !form.currentState!.validate()) return;
    if (!acceptedTerms) {
      setState(() => error = '請先閱讀並同意使用條款及社群守則。');
      return;
    }
    if (registering &&
        (challengeId == null || codePhone != normalizedPhone())) {
      setState(() => error = '請先取得 WhatsApp 驗證碼。');
      return;
    }
    setState(() {
      error = null;
      busy = true;
    });
    try {
      final result = await widget
          .api(registering ? 'auth/register' : 'auth/login', {
            'username': username.text.trim(),
            'password': password.text,
            if (registering) 'name': name.text.trim(),
            if (registering) 'community_id': districtId!,
            if (registering) 'phone': normalizedPhone(),
            if (registering) 'challenge_id': challengeId,
            if (registering) 'verification_code': verificationCode.text.trim(),
          });
      if (mounted) {
        TextInput.finishAutofillContext();
        Navigator.pop(context, result['token'] as String);
      }
    } catch (problem) {
      if (mounted) {
        setState(() {
          error = problem is FormatException ? problem.message : '無法連線，請稍後再試';
          busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final action = registering ? '註冊' : '登入';
    final wait = resendWait;
    final countdown = '${wait ~/ 60}:${(wait % 60).toString().padLeft(2, '0')}';
    return Scaffold(
      appBar: AppBar(title: Text(action)),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 440),
            child: AutofillGroup(
              onDisposeAction: AutofillContextAction.cancel,
              child: Form(
                key: form,
                child: ListView(
                  shrinkWrap: true,
                  scrollCacheExtent: const ScrollCacheExtent.pixels(600),
                  padding: const EdgeInsets.all(24),
                  children: [
                    AspectRatio(
                      aspectRatio: 16 / 9,
                      child: LifebuoyIllustration(
                        scene: 'login',
                        color: Theme.of(context).colorScheme.surfaceContainer,
                      ),
                    ),
                    const SizedBox(height: 24),
                    if (registering) ...[
                      TextFormField(
                        controller: name,
                        enabled: !busy,
                        textInputAction: TextInputAction.next,
                        decoration: const InputDecoration(labelText: '顯示名稱'),
                        validator: (value) {
                          final length = value?.trim().length ?? 0;
                          return length >= 1 && length <= 100
                              ? null
                              : '請輸入顯示名稱';
                        },
                      ),
                      const SizedBox(height: 12),
                      DropdownButtonFormField<String>(
                        initialValue: districtId,
                        isExpanded: true,
                        menuMaxHeight: 360,
                        decoration: const InputDecoration(
                          labelText: '香港地區（必選）',
                        ),
                        hint: const Text('請選擇十八區之一'),
                        items: [
                          for (final district in _districtNames.entries)
                            DropdownMenuItem(
                              value: district.key,
                              child: Text(district.value),
                            ),
                        ],
                        onChanged: busy ? null : (value) => districtId = value,
                        validator: (value) => value == null ? '請選擇香港地區' : null,
                      ),
                      const SizedBox(height: 12),
                    ],
                    TextFormField(
                      controller: username,
                      enabled: !busy,
                      autocorrect: false,
                      autofillHints: const [AutofillHints.username],
                      textInputAction: TextInputAction.next,
                      decoration: const InputDecoration(labelText: '使用者名稱'),
                      validator: (value) {
                        return RegExp(
                              r'^[a-zA-Z0-9_]{3,32}$',
                            ).hasMatch(value?.trim() ?? '')
                            ? null
                            : '請輸入 3 至 32 個英文字母、數字或底線';
                      },
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: password,
                      enabled: !busy,
                      obscureText: obscurePassword,
                      autocorrect: false,
                      enableSuggestions: false,
                      autofillHints: [
                        registering
                            ? AutofillHints.newPassword
                            : AutofillHints.password,
                      ],
                      textInputAction: registering
                          ? TextInputAction.next
                          : TextInputAction.done,
                      onFieldSubmitted: registering ? null : (_) => submit(),
                      decoration: InputDecoration(
                        labelText: '密碼',
                        suffixIcon: IconButton(
                          tooltip: obscurePassword ? '顯示密碼' : '隱藏密碼',
                          onPressed: () => setState(
                            () => obscurePassword = !obscurePassword,
                          ),
                          icon: Icon(
                            obscurePassword
                                ? Icons.visibility_outlined
                                : Icons.visibility_off_outlined,
                          ),
                        ),
                      ),
                      validator: (value) {
                        final text = value ?? '';
                        if (text.isEmpty) return '請輸入密碼';
                        if (registering &&
                            (text.length < 12 ||
                                utf8.encode(text).length > 256)) {
                          return '請使用至少 12 個字元的密碼';
                        }
                        return null;
                      },
                    ),
                    if (registering) ...[
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: confirmation,
                        enabled: !busy,
                        obscureText: obscurePassword,
                        autocorrect: false,
                        enableSuggestions: false,
                        textInputAction: TextInputAction.done,
                        onFieldSubmitted: (_) => submit(),
                        decoration: const InputDecoration(labelText: '確認密碼'),
                        validator: (value) {
                          if (value == null || value.isEmpty) return '請再次輸入密碼';
                          return value == password.text ? null : '兩次輸入的密碼不一致';
                        },
                      ),
                      const SizedBox(height: 12),
                      TextFormField(
                        controller: phone,
                        enabled: !busy,
                        keyboardType: TextInputType.phone,
                        decoration: const InputDecoration(
                          labelText: 'WhatsApp 電話號碼',
                          hintText: '香港號碼或 +國際區號',
                        ),
                        onChanged: (_) {
                          setState(() {
                            sendError = null;
                            if (codePhone != normalizedPhone()) {
                              challengeId = null;
                              verificationCode.clear();
                            }
                          });
                        },
                        validator: (value) => (value?.trim().isEmpty ?? true)
                            ? '請輸入 WhatsApp 電話號碼'
                            : null,
                      ),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(
                        onPressed: busy || wait > 0 ? null : sendCode,
                        icon: const Icon(Icons.sms_outlined),
                        label: Text(
                          wait > 0
                              ? '${reachedSendLimit ? '已達發送上限' : '重新發送'} · $countdown'
                              : challengeId == null
                              ? '發送 WhatsApp 驗證碼'
                              : '重新發送驗證碼',
                        ),
                      ),
                      if (sendError case final String message)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Semantics(
                            liveRegion: true,
                            child: Text(
                              message,
                              style: TextStyle(
                                color: Theme.of(context).colorScheme.error,
                              ),
                            ),
                          ),
                        ),
                      if (challengeId != null) ...[
                        const Text('如符合註冊條件，你會收到 WhatsApp 驗證碼，有效期 10 分鐘。'),
                        const SizedBox(height: 8),
                        TextFormField(
                          controller: verificationCode,
                          enabled: !busy,
                          keyboardType: TextInputType.number,
                          autofillHints: const [AutofillHints.oneTimeCode],
                          decoration: const InputDecoration(
                            labelText: '6 位驗證碼',
                          ),
                          validator: (value) =>
                              RegExp(r'^\d{6}$').hasMatch(value?.trim() ?? '')
                              ? null
                              : '請輸入 6 位驗證碼',
                        ),
                      ],
                    ],
                    CheckboxListTile(
                      value: acceptedTerms,
                      onChanged: busy
                          ? null
                          : (value) =>
                                setState(() => acceptedTerms = value ?? false),
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: const Text('我同意使用條款及社群守則'),
                      subtitle: const Text(
                        '對色情、仇恨、威脅及騷擾零容忍。可舉報或封鎖，管理員會在 24 小時內處理，移除違規內容及停用違規帳戶。',
                      ),
                    ),
                    if (error case final String message)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text(
                          message,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      ),
                    const SizedBox(height: 24),
                    FilledButton(
                      onPressed: busy ? null : submit,
                      child: Text(action),
                    ),
                    if (!registering && widget.biometricLogin != null)
                      OutlinedButton.icon(
                        onPressed: busy ? null : unlock,
                        icon: const Icon(Icons.fingerprint),
                        label: const Text('指紋／生物認證登入'),
                      ),
                    if (busy) const LinearProgressIndicator(),
                    const SizedBox(height: 20),
                    TextButton(
                      onPressed: busy
                          ? null
                          : () {
                              form.currentState?.reset();
                              password.clear();
                              confirmation.clear();
                              setState(() {
                                registering = !registering;
                                districtId = null;
                                obscurePassword = true;
                                error = null;
                                sendError = null;
                              });
                            },
                      child: Text(registering ? '已有帳號？登入' : '建立帳號'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
