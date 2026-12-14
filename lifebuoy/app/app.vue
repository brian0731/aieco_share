<script setup lang="ts">
import type { DropdownMenuItem, NavigationMenuItem, TableColumn } from '@nuxt/ui'
import { displayValue, formatAdminDate, sections, statusKey, type AdminDashboard, type AdminListPage, type AdminMemberPage, type AdminRow, type DateOrder, type SectionKey } from './utils/admin-display'

type Action = { label: string, subject: string, path: string, body: Record<string, string>, needsReason?: boolean }
type View = SectionKey | 'overview'
const sessionKey = 'lifebuoy.admin.session'
const token = ref('')
const authMode = ref<'login' | 'register'>('login')
const authUsername = ref('')
const authPassword = ref('')
const authConfirm = ref('')
const authEmail = ref('')
const setupCode = ref('')
const challenge = ref('')
const emailCode = ref('')
const adminOpen = ref(false)
const adminList = ref<Array<{ id: string, username: string, email: string, created_at: string }>>([])
const adminSort = ref<DateOrder>('desc')
const adminMode = ref<'list' | 'register' | 'password'>('list')
const currentPassword = ref('')
const newPassword = ref('')
const newPasswordConfirm = ref('')
const authMessage = ref('')
const bootstrapRegistrationAvailable = ref(false)
const dashboard = ref<AdminDashboard>()
const restoringSession = ref(true)
const busy = ref(false)
const error = ref('')
const notice = ref('')
const view = ref<View>('overview')
const sidebarOpen = ref(false)
const query = ref('')
const page = ref(1)
const district = ref('all')
const listPage = ref<AdminListPage>()
const listLoading = ref(false)
const listError = ref('')
const dateSort = ref<DateOrder>('desc')
const exporting = ref(false)
const dateOptions = [
  { label: '建立日期 · 新到舊', value: 'desc' },
  { label: '建立日期 · 舊到新', value: 'asc' },
]
const pendingAction = ref<Action>()
const actionOpen = ref(false)
const reason = ref('')
const record = ref<AdminRow>()
const recordOpen = ref(false)
const memberPhone = ref('')
const pageSize = 10
const keys = Object.keys(sections) as SectionKey[]
const section = computed(() => view.value === 'overview' ? null : view.value)
const title = computed(() => section.value ? sections[section.value].label : '總覽')
const districtOptions = computed(() => [
  { value: 'all', label: '全部地區' },
  ...(dashboard.value?.districts ?? []).map(({ id, name, count }) => ({
    value: id, label: `${name}（${count}）`,
  })),
])

function navigate(next: View) {
  view.value = next
  query.value = ''
  sidebarOpen.value = false
}

const navigation = computed<NavigationMenuItem[]>(() => [
  { label: '總覽', icon: 'i-lucide-layout-dashboard', active: view.value === 'overview', onSelect: () => navigate('overview') },
  ...keys.map(key => ({
    label: sections[key].label, icon: sections[key].icon, active: view.value === key, onSelect: () => navigate(key),
  })),
])

const columns = computed<TableColumn<AdminRow>[]>(() => {
  const key = section.value
  if (!key) return []
  return [
    ...sections[key].columns.map(([field, header]) => ({
      id: field, header, accessorFn: (row: AdminRow) => displayValue(key, row, field),
    })),
    { id: 'actions', header: '操作' },
  ]
})

const visibleRows = computed(() => listPage.value?.records ?? [])
const resultsTotal = computed(() => listPage.value?.total ?? 0)
const openDisputes = computed(() => dashboard.value?.disputes.filter(row => !row.outcome) ?? [])
const openReports = computed(() => dashboard.value?.reports.filter(row => row.state === 'pending') ?? [])
const summary = computed(() => {
  const data = dashboard.value
  if (!data) return []
  return [
    { title: '待處理內容舉報', amount: openReports.value.length, icon: sections.reports.icon, to: 'reports' },
    { title: '待處理申訴', amount: openDisputes.value.length, icon: sections.disputes.icon, to: 'disputes' },
    { title: '進行中服務', amount: data.services.filter(row => ['agreement', 'pending'].includes(String(row.state))).length, icon: sections.services.icon, to: 'services' },
    { title: '保留中交收', amount: data.exchanges.filter(row => statusKey('exchanges', row) === 'reserved').length, icon: sections.exchanges.icon, to: 'exchanges' },
    { title: '成員', amount: data.districts.reduce((total, entry) => total + entry.count, 0), icon: sections.members.icon, to: 'members' },
  ] as const
})

watch([view, query, district, dateSort], () => { page.value = 1 })

function listParams(key: SectionKey, sort: DateOrder, search: string, selected: string) {
  const params = new URLSearchParams({ sort })
  if (key === 'members' && selected !== 'all') params.set('district', selected)
  if (search.trim()) params.set('search', search.trim())
  return params
}

async function exportExcel(key: View | 'admins') {
  exporting.value = true
  error.value = ''
  const session = token.value
  const path = key === 'admins' ? 'admin-auth/export?' + new URLSearchParams({ sort: adminSort.value })
    : key === 'overview' ? 'admin/overview/export'
    : `admin/${key}/export?${listParams(key, dateSort.value, query.value, district.value)}`
  try {
    const file = await $fetch<Blob>('/api/v1/' + path, {
      headers: { Authorization: 'Bearer ' + session.trim() },
      responseType: 'blob',
    })
    if (token.value !== session) return
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `lifebuoy-${key}.xlsx`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (problem) {
    if (token.value !== session) return
    const status = (problem as { statusCode?: number }).statusCode
    if (status === 401 || status === 403) signOut()
    error.value = status === 401 || status === 403 ? '管理員登入已失效，請重新登入。' : '未能匯出 Excel，請稍後重試。'
  } finally {
    exporting.value = false
  }
}

async function call<T>(path: string, body?: Record<string, string>, signal?: AbortSignal) {
  return $fetch<T>('/api/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token.value.trim() },
    body,
    signal,
  })
}

watch([section, recordOpen, record], async ([current, open, member], _previous, onCleanup) => {
  memberPhone.value = ''
  if (current !== 'members' || !open || !member) return
  memberPhone.value = '載入中…'
  const request = new AbortController()
  onCleanup(() => request.abort())
  const params = new URLSearchParams({ district: String(member.community_id) })
  try {
    const result = await call<{ verified_phone: string | null }>(
      `admin/members/${encodeURIComponent(String(member.id))}?${params}`, undefined, request.signal,
    )
    if (!request.signal.aborted) memberPhone.value = result.verified_phone ?? '未有驗證號碼'
  } catch (problem) {
    if (request.signal.aborted) return
    const status = (problem as { statusCode?: number }).statusCode
    if (status === 401 || status === 403) {
      signOut()
      error.value = '管理員登入已失效，請重新登入。'
      return
    }
    memberPhone.value = '暫時無法載入'
  }
})

watch([section, district, query, dateSort, page, dashboard], async ([current, selected, search, sort, nextPage, data], _previous, onCleanup) => {
  listPage.value = undefined
  listError.value = ''
  listLoading.value = Boolean(current && data)
  if (!current || !data) return
  const request = new AbortController()
  onCleanup(() => request.abort())
  const params = listParams(current, sort, search, selected)
  params.set('page', String(nextPage))
  try {
    const path = `admin/${current}?${params}`
    const response = current === 'members'
      ? await call<AdminMemberPage>(path, undefined, request.signal).then(result => ({ ...result, records: result.members }))
      : await call<AdminListPage>(path, undefined, request.signal)
    if (request.signal.aborted) return
    listPage.value = response
    if (page.value !== response.page) page.value = response.page
  } catch (problem) {
    if (request.signal.aborted) return
    const status = (problem as { statusCode?: number }).statusCode
    if (status === 401 || status === 403) {
      signOut()
      error.value = '管理員登入已失效，請重新登入。'
      return
    }
    listError.value = '暫時無法載入紀錄。'
  } finally {
    if (!request.signal.aborted) listLoading.value = false
  }
}, { flush: 'post' })

const errorText: Record<string, string> = {
  invalid_token: '登入已過期，請重新登入。',
  token_required: '請先登入管理員帳號。',
  invalid_username: '帳號須為 3 至 32 個英文字母、數字或底線。',
  invalid_password: '密碼須為最少 12 個字元。',
  invalid_email: '請輸入有效的電郵地址。',
  incorrect_credentials: '帳號或密碼不正確。',
  invalid_setup_code: '首次設定碼不正確或未設定。',
  invalid_code: '驗證碼不正確、已過期或嘗試次數過多。',
  admin_exists: '帳號或電郵已被使用。',
  mail_unavailable: '電郵服務尚未設定，請檢查伺服器的 SMTP 設定。',
  mail_send_failed: '無法發送驗證電郵，請檢查 SMTP 設定。',
  try_again_later: '操作過於頻繁，請稍後再試。',
  cannot_delete_self: '不能刪除目前登入的帳號。',
  admin_required: '此帳戶沒有管理權限。',
  insufficient_balance: '會員餘額不足以執行相抵更正。',
  invalid_transition: '紀錄狀態已變更，請更新後重試。',
  retry_transaction: '資料正在更新，請稍後重試。',
  report_not_found: '找不到這筆內容舉報。',
  content_not_found: '找不到這筆刊登，請重新整理。',
  invalid_district: '無法處理此地區的刊登。',
  settings_unavailable: '無法讀取顯示設定，請檢查資料庫更新。',
  listing_not_withdrawn: '請先下架刊登，再從後台列表刪除。',
}

function authError(problem: unknown) {
  const response = problem as { data?: { statusMessage?: string } }
  return errorText[response.data?.statusMessage ?? ''] ?? '暫時無法完成，請稍後重試。'
}

async function authPost<T>(path: string, body: Record<string, string>, session = token.value) {
  return $fetch<T>('/api/v1/admin-auth/' + path, {
    method: 'POST', headers: session ? { Authorization: 'Bearer ' + session } : {}, body,
  })
}

async function requestAdminCode(register: boolean) {
  error.value = ''
  authMessage.value = ''
  if (register && authPassword.value !== authConfirm.value) { error.value = '兩次輸入的密碼不同。'; return }
  busy.value = true
  try {
    const response = await authPost<{ challenge: string }>(register ? 'register-code' : 'login-code', {
      username: authUsername.value, password: authPassword.value, email: authEmail.value, setup_code: setupCode.value,
    })
    challenge.value = response.challenge
    authPassword.value = ''
    authConfirm.value = ''
    authMessage.value = '驗證碼已發送到電郵，請在 10 分鐘內輸入。'
  } catch (problem) { error.value = authError(problem) } finally { busy.value = false }
}

async function refreshAdminSetupStatus() {
  try {
    const status = await $fetch<{ bootstrapRegistrationAvailable: boolean }>('/api/v1/admin-auth/status', { cache: 'no-store' })
    bootstrapRegistrationAvailable.value = status.bootstrapRegistrationAvailable
    if (!bootstrapRegistrationAvailable.value && authMode.value === 'register') authMode.value = 'login'
  } catch {
    bootstrapRegistrationAvailable.value = false
  }
}

async function verifyAdminCode() {
  busy.value = true
  error.value = ''
  try {
    const response = await authPost<{ token?: string, registered?: boolean }>('verify', { challenge: challenge.value, code: emailCode.value, setup_code: setupCode.value })
    if (response.token) { token.value = response.token; storeSession(token.value) }
    challenge.value = ''
    emailCode.value = ''
    setupCode.value = ''
    authMessage.value = ''
    await refreshAdminSetupStatus()
    if (response.registered) { authMessage.value = '管理員已登記，可以在清單中管理。'; adminMode.value = 'list'; await openAdminManagement() }
    else adminOpen.value = false
  } catch (problem) { error.value = authError(problem); return } finally { busy.value = false }
  await load()
}

async function openAdminManagement() {
  adminOpen.value = true
  adminMode.value = 'list'
  error.value = ''
  challenge.value = ''
  const sort = adminSort.value
  const session = token.value
  try {
    const result = await call<{ admins: typeof adminList.value }>(`admin-auth/list?sort=${sort}`)
    if (adminOpen.value && adminSort.value === sort && token.value === session) adminList.value = result.admins
  } catch (problem) {
    if (adminOpen.value && adminSort.value === sort && token.value === session) error.value = authError(problem)
  }
}

async function deleteAdmin(id: string) {
  if (!window.confirm('確定刪除這個管理員帳號？')) return
  busy.value = true
  error.value = ''
  try {
    await authPost('delete', { id })
    adminList.value = (await call<{ admins: typeof adminList.value }>(`admin-auth/list?sort=${adminSort.value}`)).admins
  } catch (problem) { error.value = authError(problem) } finally { busy.value = false }
}

async function changeAdminPassword() {
  error.value = ''
  if (newPassword.value !== newPasswordConfirm.value) { error.value = '兩次輸入的新密碼不同。'; return }
  busy.value = true
  try {
    await authPost('password', { current_password: currentPassword.value, new_password: newPassword.value })
    currentPassword.value = ''; newPassword.value = ''; newPasswordConfirm.value = ''
    adminOpen.value = false
    signOut()
    authMessage.value = '密碼已更新，請重新登入。'
  } catch (problem) { error.value = authError(problem) } finally { busy.value = false }
}

function storeSession(value: string) {
  try {
    if (value) window.sessionStorage.setItem(sessionKey, value)
    else window.sessionStorage.removeItem(sessionKey)
  } catch {
    // Browsers can disable session storage. The current page still works.
  }
}

onMounted(async () => {
  await refreshAdminSetupStatus()
  try {
    token.value = window.sessionStorage.getItem(sessionKey) ?? ''
  } catch {
    // The login form remains available when session storage is disabled.
  }
  try {
    if (token.value) await load()
  } finally {
    restoringSession.value = false
  }
})

async function load(action?: Action) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  const session = token.value.trim()
  let saved = false
  try {
    if (action) {
      await call(action.path, { ...action.body, ...(action.needsReason ? { reason: reason.value.trim() } : {}) })
      saved = true
      actionOpen.value = false
    }
    const data = await call<AdminDashboard>('admin')
    if (token.value.trim() !== session) return
    dashboard.value = data
    storeSession(session)
    if (saved) notice.value = '已儲存並更新紀錄。'
  } catch (problem) {
    const response = problem as { statusCode?: number, data?: { statusMessage?: string } }
    const status = response.data?.statusMessage ?? ''
    if (response.statusCode === 401 || response.statusCode === 403) signOut()
    error.value = saved ? '已儲存，暫時無法更新列表。' : errorText[status] ?? '暫時無法完成，請稍後重試。'
  } finally {
    busy.value = false
  }
}

function prepare(action: Action) {
  pendingAction.value = action
  reason.value = ''
  error.value = ''
  actionOpen.value = true
}

function actions(key: SectionKey, row: AdminRow): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = [{
    label: '查看詳情', icon: 'i-lucide-file-text', onSelect: () => { record.value = row; recordOpen.value = true },
  }]
  if ((key === 'posts' || key === 'items') && !Number(row.withdrawn)) {
    const label = key === 'posts' ? '刪除／下架互助刊登' : '刪除／下架換物刊登'
    items.push({ label, icon: 'i-lucide-trash-2', onSelect: () => prepare({
      label, subject: displayValue(key, row, 'title'),
      path: `admin-${key}/${row.id}/withdraw`, body: { community_id: String(row.community_id) }, needsReason: true,
    }) })
  }
  if ((key === 'posts' || key === 'items') && Number(row.withdrawn)) {
    items.push({ label: '從後台及 App 隱藏', icon: 'i-lucide-eye-off', onSelect: () => prepare({
      label: '從後台及 App 隱藏', subject: displayValue(key, row, 'title'),
      path: `admin-${key}/${row.id}/hide`, body: { community_id: String(row.community_id) }, needsReason: true,
    }) })
  }
  if (key === 'reports' && row.state === 'pending') {
    for (const [outcome, label, icon] of [
      ['removed', '下架內容', 'i-lucide-eye-off'],
      ['ejected', '下架並停用帳戶', 'i-lucide-user-x'],
      ['dismissed', '駁回舉報', 'i-lucide-check'],
    ] as const) {
      items.push({ label, icon, onSelect: () => prepare({
        label, subject: displayValue(key, row, 'target_name'),
        path: `reports/${row.id}/resolve`, body: { outcome }, needsReason: true,
      }) })
    }
  }
  if (key === 'reports' && row.state === 'removed') {
    items.push({ label: '停用違規帳戶', icon: 'i-lucide-user-x', onSelect: () => prepare({
      label: '停用違規帳戶', subject: displayValue(key, row, 'target_name'),
      path: `reports/${row.id}/resolve`, body: { outcome: 'ejected' }, needsReason: true,
    }) })
  }
  if (key === 'disputes') {
    const collection = row.kind === 'service' ? 'services' : 'exchanges'
    const path = `${collection}/${row.trade_id}/resolve`
    const subject = displayValue(key, row, 'trade_title')
    for (const [outcome, label] of [['restore', '恢復評價'], ['exclude', '排除評價']] as const) {
      items.push({ label, onSelect: () => prepare({
        label, subject, path, body: { outcome, community_id: String(row.community_id) }, needsReason: true,
      }) })
    }
  }
  if (key === 'services' && row.state === 'settled' && row.minutes != null) {
    items.push({ label: '相抵更正', icon: 'i-lucide-rotate-ccw', onSelect: () => prepare({
      label: '相抵更正', subject: displayValue(key, row, 'title'),
      path: `services/${row.id}/reverse`, body: { community_id: String(row.community_id) }, needsReason: true,
    }) })
  }
  if (key === 'exchanges' && statusKey(key, row) === 'expired') {
    items.push({ label: '釋出逾期保留', icon: 'i-lucide-unlock', onSelect: () => prepare({
      label: '釋出逾期保留', subject: `${row.offered_title ?? '—'} ⇄ ${row.wanted_title ?? '—'}`,
      path: `exchanges/${row.id}/expire`, body: { community_id: String(row.community_id) },
    }) })
  }
  return items
}

function badge(key: SectionKey, row: AdminRow) {
  const status = statusKey(key, row)
  if (['unresolved', 'expired', 'agreement', 'pending', 'proposed'].includes(status)) return 'warning'
  if (['completed', 'settled', 'restore', 'available', 'published'].includes(status)) return 'success'
  return 'neutral'
}

function signOut() {
  if (token.value) void authPost('logout', {}).catch(() => {})
  storeSession('')
  dashboard.value = undefined
  token.value = ''
  error.value = ''
  notice.value = ''
  district.value = 'all'
  recordOpen.value = false
  actionOpen.value = false
  adminOpen.value = false
  adminList.value = []
  navigate('overview')
}

useHead({ title: '社區救生圈管理', htmlAttrs: { lang: 'zh-Hant-HK' } })
</script>

<template>
  <UApp>
    <main v-if="!dashboard" class="min-h-dvh bg-muted px-5 py-12 sm:grid sm:place-items-center">
      <UCard class="mx-auto w-full max-w-sm">
        <div class="mb-7 flex items-center gap-3">
          <span class="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <UIcon name="i-lucide-life-buoy" class="size-5" />
          </span>
          <h1 class="text-xl font-semibold">社區救生圈管理</h1>
        </div>
        <p v-if="restoringSession" role="status" class="text-sm text-muted">正在驗證登入…</p>
        <form v-else class="space-y-4" @submit.prevent="challenge ? verifyAdminCode() : requestAdminCode(authMode === 'register')">
          <template v-if="!challenge">
            <UFormField label="管理員帳號" required><UInput v-model="authUsername" autocomplete="username" required :disabled="busy" class="w-full" /></UFormField>
            <UFormField label="密碼" required><UInput v-model="authPassword" type="password" :autocomplete="authMode === 'login' ? 'current-password' : 'new-password'" required :disabled="busy" class="w-full" /></UFormField>
            <template v-if="authMode === 'register'">
              <UFormField label="確認密碼" required><UInput v-model="authConfirm" type="password" autocomplete="new-password" required class="w-full" /></UFormField>
              <UFormField label="驗證電郵" required><UInput v-model="authEmail" type="email" autocomplete="email" required class="w-full" /></UFormField>
              <UFormField label="首次設定碼" required><UInput v-model="setupCode" type="password" required class="w-full" /></UFormField>
              <p class="text-sm text-muted">密碼最少 12 個字元。首次設定碼由伺服器管理員設定。</p>
            </template>
          </template>
          <UFormField v-else label="電郵驗證碼" required><UInput v-model="emailCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required class="w-full" /></UFormField>
          <UAlert v-if="authMessage" color="success" variant="soft" :title="authMessage" />
          <UAlert v-if="error" color="error" variant="soft" :title="error" />
          <UButton type="submit" block :loading="busy" :label="challenge ? '確認驗證碼' : '發送電郵驗證碼'" />
          <UButton v-if="challenge" type="button" block variant="ghost" label="返回" @click="challenge = ''; emailCode = ''; authMessage = ''" />
          <UButton v-if="!challenge && bootstrapRegistrationAvailable" type="button" block variant="ghost" :label="authMode === 'login' ? '首次登記管理員' : '返回登入'" @click="authMode = authMode === 'login' ? 'register' : 'login'; error = ''" />
        </form>
      </UCard>
    </main>

    <UDashboardGroup v-else unit="rem">
      <UDashboardSidebar v-model:open="sidebarOpen" :default-size="15" :ui="{ body: 'pt-3' }">
        <template #header>
          <div class="flex min-w-0 items-center gap-3">
            <span class="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <UIcon name="i-lucide-life-buoy" class="size-5" />
            </span>
            <div class="min-w-0">
              <p class="font-semibold">社區救生圈管理</p>
              <p class="truncate text-xs text-muted">{{ dashboard.community || '管理社區' }}</p>
            </div>
          </div>
        </template>
        <UNavigationMenu :items="navigation" orientation="vertical" />
      </UDashboardSidebar>

      <UDashboardPanel :ui="{ body: 'bg-muted/40 gap-6' }">
        <template #header>
          <UDashboardNavbar :title="title">
            <template #leading><UDashboardSidebarToggle /></template>
            <template #right>
              <UButton icon="i-lucide-refresh-cw" label="更新" color="neutral" variant="ghost" :loading="busy" @click="load()" />
              <UButton icon="i-lucide-users-round" label="管理員" color="neutral" variant="ghost" :disabled="busy" @click="openAdminManagement" />
              <UButton icon="i-lucide-log-out" label="登出" color="neutral" variant="ghost" :disabled="busy" @click="signOut" />
            </template>
          </UDashboardNavbar>
        </template>

        <template #body>
          <UAlert v-if="error && !actionOpen" color="error" variant="soft" :title="error" />
          <UAlert v-if="notice" color="success" variant="soft" :title="notice" />

          <section v-if="!section || section === 'posts' || section === 'items'" class="flex flex-wrap items-center justify-between gap-3 border-b border-default px-1 pb-4" aria-label="App 刊登顯示設定">
            <div>
              <p class="font-semibold">App 顯示已下架項目</p>
              <p class="text-sm text-muted">適用於社區互助及物品交換，一個月後自動隱藏。</p>
            </div>
            <USwitch :model-value="dashboard.show_withdrawn_listings" :disabled="busy"
              aria-label="App 顯示已下架項目"
              @update:model-value="value => load({ label: 'App 顯示設定', subject: '', path: 'admin-settings/withdrawn-visibility', body: { visible: String(value) } })" />
          </section>

          <template v-if="!section">
            <div class="flex justify-end"><UButton label="匯出 Excel" icon="i-lucide-download" variant="outline" :loading="exporting" @click="exportExcel('overview')" /></div>
            <section aria-label="社區總覽" class="overflow-x-auto rounded-lg border border-default bg-default">
              <div class="grid min-w-[700px] grid-cols-5 divide-x divide-default">
                <button v-for="card in summary" :key="card.to" type="button"
                  class="flex items-start gap-3 p-4 text-left hover:bg-elevated/50 sm:p-5"
                  @click="navigate(card.to)">
                  <UIcon :name="card.icon" class="mt-0.5 size-5 shrink-0 text-primary" />
                  <span>
                    <span class="block text-sm text-muted">{{ card.title }}</span>
                    <span class="mt-1 block text-2xl font-semibold tabular-nums">{{ card.amount }}</span>
                  </span>
                </button>
              </div>
            </section>
            <section aria-labelledby="open-disputes" class="rounded-lg border border-default bg-default">
              <div class="flex items-center justify-between gap-4 border-b border-default px-4 py-3 sm:px-5">
                <h2 id="open-disputes" class="font-semibold">待處理申訴</h2>
                <UButton label="查看申訴" icon="i-lucide-arrow-right" trailing variant="ghost" @click="navigate('disputes')" />
              </div>
              <ul v-if="openDisputes.length" class="divide-y divide-default">
                <li v-for="row in openDisputes.slice(0, 5)" :key="String(row.kind) + row.trade_id"
                  class="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
                  <span class="min-w-0 wrap-break-word">
                    <span class="block font-medium">{{ displayValue('disputes', row, 'trade_title') }}</span>
                    <span class="text-sm text-muted">{{ displayValue('disputes', row, 'reporter_name') }} · {{ displayValue('disputes', row, 'created_at') }}</span>
                  </span>
                  <UBadge color="warning" variant="soft" label="待處理" />
                </li>
              </ul>
              <p v-else class="px-4 py-7 text-sm text-muted sm:px-5">目前沒有待處理申訴</p>
            </section>
          </template>

          <section v-else class="min-w-0 overflow-hidden rounded-lg border border-default bg-default" :aria-label="title">
            <div class="flex flex-wrap items-center justify-between gap-3 border-b border-default px-4 py-3">
              <div class="flex w-full flex-wrap gap-2 sm:w-auto">
                <USelect v-if="section === 'members'" v-model="district" :items="districtOptions" aria-label="地區" class="w-full sm:w-44" />
                <UInput v-model="query" icon="i-lucide-search" :maxlength="100"
                  :placeholder="section === 'members' ? '搜尋名稱或使用者名稱' : '搜尋' + title"
                  :aria-label="'搜尋' + title" class="w-full sm:w-64" />
              </div>
              <div class="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <USelect v-model="dateSort" :items="dateOptions" aria-label="建立日期排序" />
                <UButton label="匯出 Excel" icon="i-lucide-download" variant="outline" :loading="exporting" @click="exportExcel(section)" />
                <span v-if="!listLoading" class="text-sm tabular-nums text-muted">{{ resultsTotal }} 筆</span>
              </div>
            </div>
            <UAlert v-if="listError" color="error" variant="soft" :title="listError" />
            <UTable v-else :key="section" :data="visibleRows" :columns="columns" :loading="listLoading"
              :empty="query.trim() ? '找不到符合的紀錄' : section === 'members' ? '此範圍目前沒有成員'
                : section === 'reports' ? '目前沒有內容舉報' : section === 'disputes' ? '目前沒有交易申訴' : '目前沒有紀錄'"
              :ui="{ td: 'align-top max-w-72 whitespace-normal wrap-break-word' }">
              <template #state-cell="{ row }">
                <UBadge :color="badge(section, row.original)" variant="soft" :label="displayValue(section, row.original, 'state')" />
              </template>
              <template #outcome-cell="{ row }">
                <UBadge :color="badge(section, row.original)" variant="soft" :label="displayValue(section, row.original, 'outcome')" />
              </template>
              <template #actions-cell="{ row }">
                <UDropdownMenu :items="actions(section, row.original)" :content="{ align: 'end' }">
                  <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" aria-label="紀錄操作" />
                </UDropdownMenu>
              </template>
            </UTable>
            <div v-if="resultsTotal > pageSize" class="flex justify-end border-t border-default p-3">
              <UPagination v-model:page="page" :items-per-page="pageSize" :total="resultsTotal" :sibling-count="0" />
            </div>
          </section>
        </template>
      </UDashboardPanel>
    </UDashboardGroup>

    <UModal v-model:open="adminOpen" title="管理員帳號">
      <template #body>
        <div class="space-y-4">
          <UAlert v-if="error" color="error" variant="soft" :title="error" />
          <UAlert v-if="authMessage" color="success" variant="soft" :title="authMessage" />
          <template v-if="adminMode === 'list'">
            <div class="flex flex-wrap gap-2">
              <USelect v-model="adminSort" :items="dateOptions" aria-label="管理員建立日期排序" @update:model-value="openAdminManagement" />
              <UButton label="匯出 Excel" icon="i-lucide-download" variant="outline" :loading="exporting" @click="exportExcel('admins')" />
            </div>
            <ul class="divide-y divide-default"><li v-for="admin in adminList" :key="admin.id" class="flex items-center justify-between gap-3 py-3"><span><strong>{{ admin.username }}</strong><span class="block text-sm text-muted">{{ admin.email }}</span><span class="block text-xs text-muted">{{ formatAdminDate(admin.created_at) }}</span></span><UButton label="刪除" color="error" variant="ghost" :disabled="busy" @click="deleteAdmin(admin.id)" /></li></ul>
            <div class="flex flex-wrap gap-2"><UButton label="新增管理員" @click="adminMode = 'register'; authUsername = ''; authEmail = ''; authPassword = ''; authConfirm = ''; error = ''" /><UButton label="更改密碼" color="neutral" variant="outline" @click="adminMode = 'password'; error = ''" /></div>
          </template>
          <form v-else-if="adminMode === 'register'" class="space-y-4" @submit.prevent="challenge ? verifyAdminCode() : requestAdminCode(true)">
            <template v-if="!challenge">
              <UFormField label="管理員帳號" required><UInput v-model="authUsername" required class="w-full" /></UFormField>
              <UFormField label="驗證電郵" required><UInput v-model="authEmail" type="email" required class="w-full" /></UFormField>
              <UFormField label="密碼（最少 12 個字元）" required><UInput v-model="authPassword" type="password" required class="w-full" /></UFormField>
              <UFormField label="確認密碼" required><UInput v-model="authConfirm" type="password" required class="w-full" /></UFormField>
            </template>
            <UFormField v-else label="電郵驗證碼" required><UInput v-model="emailCode" inputmode="numeric" maxlength="6" required class="w-full" /></UFormField>
            <div class="flex gap-2"><UButton type="submit" :loading="busy" :label="challenge ? '確認並登記' : '發送驗證碼'" /><UButton type="button" label="返回" color="neutral" variant="outline" @click="adminMode = 'list'; challenge = ''; authMessage = ''; error = ''" /></div>
          </form>
          <form v-else class="space-y-4" @submit.prevent="changeAdminPassword">
            <UFormField label="目前密碼" required><UInput v-model="currentPassword" type="password" autocomplete="current-password" required class="w-full" /></UFormField>
            <UFormField label="新密碼（最少 12 個字元）" required><UInput v-model="newPassword" type="password" autocomplete="new-password" required class="w-full" /></UFormField>
            <UFormField label="確認新密碼" required><UInput v-model="newPasswordConfirm" type="password" autocomplete="new-password" required class="w-full" /></UFormField>
            <div class="flex gap-2"><UButton type="submit" label="更改密碼" :loading="busy" /><UButton type="button" label="返回" color="neutral" variant="outline" @click="adminMode = 'list'; error = ''" /></div>
          </form>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="recordOpen" :title="(section ? sections[section].label : '') + '詳情'">
      <template #body>
        <dl v-if="section && record" class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm">
          <template v-for="[key, label] in sections[section].columns" :key="key">
            <dt class="text-muted">{{ label }}</dt>
            <dd class="wrap-break-word">{{ displayValue(section, record, key) }}</dd>
          </template>
          <template v-if="section === 'members'">
            <dt class="text-muted">已驗證 WhatsApp 手機</dt>
            <dd class="select-text tabular-nums" aria-live="polite">{{ memberPhone }}</dd>
          </template>
          <template v-if="record.resolution_reason">
            <dt class="text-muted">處理原因</dt><dd class="wrap-break-word">{{ record.resolution_reason }}</dd>
          </template>
          <template v-if="section === 'reports'">
            <dt class="text-muted">內容</dt><dd class="whitespace-pre-wrap wrap-break-word">{{ record.content }}</dd>
            <template v-if="record.kind === 'chat'">
              <dt class="text-muted">來源</dt><dd>舉報人裝置的訊息副本</dd>
            </template>
          </template>
          <template v-if="record.trade_id || record.service_id || record.id">
            <dt class="text-muted">參考編號</dt><dd class="font-mono text-xs wrap-break-word">{{ record.trade_id || record.service_id || record.id }}</dd>
          </template>
        </dl>
      </template>
    </UModal>

    <UModal v-model:open="actionOpen" :title="pendingAction?.label ?? '確認操作'" :description="pendingAction?.subject" :dismissible="!busy">
      <template #body>
        <form v-if="pendingAction" class="space-y-4" @submit.prevent="load(pendingAction)">
          <UFormField v-if="pendingAction.needsReason" label="處理原因" required>
            <UTextarea v-model="reason" :maxlength="pendingAction.path.startsWith('admin-') ? 400 : 500" required autofocus class="w-full" />
          </UFormField>
          <p v-if="pendingAction.path.endsWith('/hide')" class="text-sm text-muted">從後台及 App 列表一併隱藏，已有交易和帳務紀錄會保留。</p>
          <p v-else-if="pendingAction.path.startsWith('admin-')" class="text-sm text-muted">下架後 App 會顯示已下架的刊登一個月；已有交易和帳務紀錄會保留。</p>
          <p v-else class="text-sm text-muted">確認釋出這筆交收的物品保留？</p>
          <UAlert v-if="error" color="error" variant="soft" :title="error" />
          <div class="flex justify-end gap-2">
            <UButton label="取消" color="neutral" variant="outline" :disabled="busy" @click="actionOpen = false" />
            <UButton type="submit" label="確認" :loading="busy" :disabled="pendingAction.needsReason && !reason.trim()" />
          </div>
        </form>
      </template>
    </UModal>
  </UApp>
</template>
