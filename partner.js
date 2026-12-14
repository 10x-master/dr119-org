/* Dr.119 — Phase 3: 지역 총판·닥터 파트너 대시보드 */
(function () {
  'use strict';
  var D = window.Dr119;
  var api = D.api;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var esc = D.escapeHTML;
  var won = D.formatKRW;
  var SESSION_KEY = 'dr119_partner_session';

  var state = { orders: [], partners: D.SEED_PARTNERS, margins: [], contracts: [], penalties: {}, me: null };

  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg; t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = 'toast'; }, 2400);
  }
  function fmtDate(iso) {
    return iso ? new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: '2-digit', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '-';
  }
  function thumb(m) {
    if (m && m.thumb_url) return '<img class="thumb" src="' + esc(m.thumb_url) + '" alt="' + esc(m.name) + '">';
    return '<span class="thumb">' + (m && /^video\//.test(m.type) ? '🎬' : '📄') + '</span>';
  }

  /* ------------------------------------------------------------
   * 데모 로그인 (실서비스: 인증 토큰의 distributor_id 사용)
   * 우선순위: ?partner_id= → 세션 → 첫 번째 총판
   * ------------------------------------------------------------ */
  function resolveMe() {
    var ids = state.partners.distributors.map(function (d) { return d.id; });
    var q = new URLSearchParams(location.search).get('partner_id');
    var s = sessionStorage.getItem(SESSION_KEY);
    var pick = [q, s, ids[0]].find(function (x) { return x && ids.indexOf(x) !== -1; });
    sessionStorage.setItem(SESSION_KEY, pick);
    return pick;
  }

  $('#partner-select').addEventListener('change', function () {
    state.me = this.value;
    sessionStorage.setItem(SESSION_KEY, state.me);
    $('#agent-filter').value = '';
    render();
  });
  $('#inbox-filter').addEventListener('change', renderInbox);
  $('#agent-filter').addEventListener('change', function () { renderAccounts(); renderAffiliateSales(); });

  function load() {
    return Promise.all([
      api.listOrders(),
      api.getPartners(),
      api.getMargins(),
      api.getContracts(),
      api.getPenalties(),
      api.getAffiliateSales ? api.getAffiliateSales() : Promise.resolve([])
    ]).then(function (r) {
      state.orders = r[0]; state.partners = r[1]; state.margins = r[2]; state.contracts = r[3]; state.penalties = r[4];
      state.affiliateSales = r[5] || [];
      if (!state.me) state.me = resolveMe();
    });
  }

  function myDist() { return state.partners.distributors.find(function (d) { return d.id === state.me; }); }
  function myAgents() { return D.agentsOfDistributor(state.partners, state.me); }

  /** 이번 달 내 정산 행 (본사 정산과 동일한 공식 → 금액 불일치 원천 차단) */
  function myBilling(month) {
    var rows = D.computeBilling({
      orders: state.orders, partners: state.partners, contracts: state.contracts,
      margins: state.margins, penalties: state.penalties, month: month
    });
    return rows.find(function (r) { return r.distributor_id === state.me; });
  }

  function render() {
    var d = myDist();
    $('#partner-select').innerHTML = state.partners.distributors.map(function (x) {
      return '<option value="' + esc(x.id) + '"' + (x.id === state.me ? ' selected' : '') + '>' + esc(x.name) + '</option>';
    }).join('');
    $('#partner-title').textContent = (d ? d.name : '') + ' 대시보드';
    var agents = myAgents();
    var cur = $('#agent-filter').value;
    $('#agent-filter').innerHTML = '<option value="">전체 QR</option>' + agents.map(function (a) {
      return '<option value="' + esc(a.agent_id) + '"' + (a.agent_id === cur ? ' selected' : '') + '>' + esc(a.agent_id + ' · ' + a.name) + '</option>';
    }).join('');
    renderKPIs(); renderInbox(); renderAccounts(); renderPassive(); renderQR(); renderAffiliateSales();
  }

  /* ---------- 패시브 인컴 모니터링 KPI ---------- */
  function renderKPIs() {
    var month = D.currentMonthKey();
    $('#month-label').textContent = month.replace('-', '년 ') + '월';
    var b = myBilling(month);
    var pending = state.orders.filter(function (o) {
      return o.assigned_distributor_id === state.me && o.status === 'CONFIRMED' && o.service.type === 'DOCTOR_VISIT';
    }).length;
    var card = function (label, value, sub, accent, id) {
      return '<div class="kpi' + (accent ? ' accent' : '') + '"' + (id ? ' id="' + id + '"' : '') + '><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>';
    };
    $('#kpis').innerHTML =
      card('이번 달 확정 수수료', won(b.payout), '공임 + 부가수수료 − 차감', true, 'kpi-payout') +
      card('설치 공임비', won(b.labor_total), b.order_count + '건 확정', false, 'kpi-labor') +
      card('부가 마진 (패시브 인컴)', won(b.commission_total), b.commission_lines.length + '개 활성 계약', false, 'kpi-commission') +
      card('본사 차감', b.penalty ? '−' + won(b.penalty) : '0원', b.penalty_memo || '', false, 'kpi-penalty') +
      card('설치 대기 오더', pending + '건', '', false, 'kpi-pending');
  }

  /* ---------- 1. 오더 수신함 ---------- */
  function renderInbox() {
    var f = $('#inbox-filter').value;
    var list = state.orders.filter(function (o) {
      if (o.assigned_distributor_id !== state.me || o.service.type !== 'DOCTOR_VISIT' || !o.settlement) return false;
      if (o.status !== 'CONFIRMED' && o.status !== 'COMPLETED') return false;
      return !f || o.status === f;
    }).sort(function (a, b) { return a.settlement.confirmed_at < b.settlement.confirmed_at ? 1 : -1; });

    $('#inbox').innerHTML = list.map(function (o) {
      var done = o.status === 'COMPLETED';
      return '<article class="order-card' + (done ? ' done' : '') + '" data-id="' + esc(o.order_id) + '">' +
        '<div style="display:flex;justify-content:space-between;align-items:center"><span class="mono">' + esc(o.order_id) + '</span><span class="chip ' + esc(o.status) + '">' + esc(D.ORDER_STATUS[o.status]) + '</span></div>' +
        '<div><div class="meta">설치 공임비 (본사 확정)</div><div class="fee">' + won(o.settlement.labor_fee) + '</div>' +
        '<div class="meta">정액 400,000 − 화물비 ' + o.settlement.freight_cost.toLocaleString('ko-KR') + ' (본사 부담)</div></div>' +
        '<div class="thumbs">' + (o.media || []).map(thumb).join('') + '</div>' +
        '<div>📞 <a href="tel:' + esc(o.customer.phone) + '"><b>' + esc(o.customer.phone) + '</b></a>' +
          (o.customer.auth_provider === 'KAKAO' ? ' <span class="chip kakao-chip">카카오</span>' : '') + '</div>' +
        (o.customer.region ? '<div class="meta">지역: ' + esc(o.customer.region) + '</div>' : '') +
        (o.customer.note ? '<div class="meta">증상: ' + esc(o.customer.note) + '</div>' : '') +
        '<div class="meta">유입 QR: ' + esc((o.attribution && o.attribution.agent_id) || '직접 유입') + ' · 배차 ' + fmtDate(o.settlement.confirmed_at) + '</div>' +
        (done ? '' : '<button class="btn primary btn-done" type="button">설치 완료 보고</button>') +
        '</article>';
    }).join('');
    $('#inbox-empty').hidden = list.length > 0;
  }

  $('#inbox').addEventListener('click', function (e) {
    var b = e.target.closest('.btn-done');
    if (!b) return;
    var id = b.closest('[data-id]').getAttribute('data-id');
    if (!window.confirm('설치 완료로 보고할까요?')) return;
    api.updateOrderStatus(id, 'COMPLETED', 'PARTNER:' + state.me)
      .then(function () { toast('설치 완료 보고됨'); return refresh(); })
      .catch(function (err) { toast(err.message, true); });
  });

  /* ---------- 2. 내 식당 (My Accounts) ---------- */
  /** 식당(연락처)별로 묶고, 가장 오래된 접수의 agent_id를 귀속 QR로 본다 (First-touch) */
  function myAccounts() {
    var mine = {};
    myAgents().forEach(function (a) { mine[a.agent_id] = true; });
    var byPhone = {};
    state.orders.slice().sort(function (a, b) { return a.created_at < b.created_at ? -1 : 1; }).forEach(function (o) {
      var p = o.customer.phone;
      if (!byPhone[p]) byPhone[p] = { phone: p, agent_id: null, first_at: null, orders: [] };
      var acc = byPhone[p];
      if (!acc.agent_id && o.attribution && o.attribution.agent_id) {
        acc.agent_id = o.attribution.agent_id;
        acc.first_at = o.attribution.first_touch_at || o.created_at;
      }
      acc.orders.push(o);
    });
    return Object.keys(byPhone).map(function (k) { return byPhone[k]; })
      .filter(function (a) { return a.agent_id && mine[a.agent_id]; });
  }

  function renderAccounts() {
    var filter = $('#agent-filter').value;
    var lines = myBilling(D.currentMonthKey()).commission_lines;
    var list = myAccounts().filter(function (a) { return !filter || a.agent_id === filter; });
    $('#acc-table tbody').innerHTML = list.length ? list.map(function (a) {
      var last = a.orders[a.orders.length - 1];
      var my = lines.filter(function (l) { return l.customer_phone === a.phone; });
      var comm = my.reduce(function (s, l) { return s + l.commission; }, 0);
      return '<tr><td><b>' + esc(a.phone) + '</b></td><td class="mono">' + esc(a.agent_id) + '</td><td>' + fmtDate(a.first_at) + '</td>' +
        '<td class="num">' + a.orders.length + '</td><td><span class="chip ' + esc(last.status) + '">' + esc(D.ORDER_STATUS[last.status]) + '</span></td>' +
        '<td class="num">' + my.length + '</td><td class="num ' + (comm ? 'pos strong' : '') + '">' + won(comm) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="empty">아직 내 QR로 유입된 식당이 없습니다.</td></tr>';
  }

  /* ---------- 3. 패시브 인컴 ---------- */
  function renderPassive() {
    var lines = myBilling(D.currentMonthKey()).commission_lines;
    $('#pi-table tbody').innerHTML = lines.length ? lines.map(function (l) {
      return '<tr><td class="mono">' + esc(l.contract_id) + '</td><td>' + esc(l.customer_phone) + '</td><td class="mono">' + esc(l.agent_id) + '</td>' +
        '<td>' + esc(l.item_name) + '</td><td class="num">' + won(l.monthly_amount) + '</td><td class="num">' + l.share_pct + '%</td>' +
        '<td class="num pos strong">' + won(l.commission) + '</td></tr>';
    }).join('') : '<tr><td colspan="7" class="empty">이번 달 활성 부가 계약이 없습니다.</td></tr>';
    var total = lines.reduce(function (s, l) { return s + l.commission; }, 0);
    $('#pi-table tfoot').innerHTML = '<tr><td colspan="6">이번 달 부가 마진 합계</td><td class="num" id="pi-total">' + won(total) + '</td></tr>';
  }

  function renderQR() {
    $('#qr-table tbody').innerHTML = myAgents().map(function (a) {
      return '<tr><td class="mono">' + esc(a.agent_id) + '</td><td>' + esc(a.name) + '</td><td>' + (a.role === 'DOCTOR' ? '닥터' : '총판') + '</td>' +
        '<td><span class="qr-link">https://dr119.org/?agent_id=' + esc(a.agent_id) + '</span></td></tr>';
    }).join('');
  }

  /* ---------- 5. 내 QR 1년 수익 배분 실적 ---------- */
  function renderAffiliateSales() {
    var tb = $('#affiliate-table tbody');
    var tf = $('#affiliate-table tfoot');
    if (!tb) return;
    var mine = {};
    myAgents().forEach(function (a) { mine[a.agent_id] = true; });
    var filter = $('#agent-filter') ? $('#agent-filter').value : '';
    var list = (state.affiliateSales || []).filter(function (s) {
      if (!mine[s.agent_id]) return false;
      if (filter && s.agent_id !== filter) return false;
      return true;
    });
    tb.innerHTML = list.length ? list.map(function (s) {
      return '<tr>' +
        '<td>' + fmtDate(s.created_at) + '</td>' +
        '<td><b>' + esc(s.customer_phone) + '</b></td>' +
        '<td>' + esc(s.product_name) + '</td>' +
        '<td class="num">' + won(s.sale_amount) + '</td>' +
        '<td class="num">' + s.commission_rate + '%</td>' +
        '<td class="num pos strong">+' + won(s.commission_amount) + '</td>' +
        '<td class="hint">' + fmtDate(s.valid_until) + '</td>' +
        '<td><span class="chip COMPLETED">' + esc(s.status) + '</span></td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="8" class="empty">아직 내 QR 고객의 1년 수익 배분 상품 구매 내역이 없습니다.</td></tr>';

    var total = list.reduce(function (sum, s) { return sum + s.commission_amount; }, 0);
    if (tf) {
      tf.innerHTML = '<tr><td colspan="5">내 QR 1년 수익 배분 수수료 합계</td><td class="num pos strong">+' + won(total) + '</td><td colspan="2"></td></tr>';
    }
  }

  function refresh() {
    if (!unlocked) return Promise.resolve();
    return load().then(render);
  }

  /* ============================================================
   * 총판 대시보드 보안 로그인 게이트 (Supabase Auth JWT 필수)
   * ============================================================ */
  var unlocked = false;
  var pollTimer = null;
  var authGate = $('#partner-auth-gate');
  var partnerMain = $('#partner-main');
  var partnerWho = $('#partner-who');
  var lockBtn = $('#btn-partner-lock');
  var changePwBtn = $('#btn-partner-changepw');
  var pwModal = $('#partner-pw-modal');
  var pwModalDesc = $('#partner-pw-modal-desc');
  var pwChangeForm = $('#partner-pw-change-form');
  var newPwInput = $('#partner-new-pw');
  var newPw2Input = $('#partner-new-pw2');
  var pwChangeMsg = $('#partner-pw-change-msg');
  var pwCancelBtn = $('#btn-partner-pw-cancel');
  var pwSaveBtn = $('#btn-partner-pw-save');
  var authForm = $('#partner-auth-form');
  var emailInput = $('#partner-email');
  var pwInput = $('#partner-pw');
  var pwToggleBtn = $('#btn-partner-toggle-pw');
  var authErr = $('#partner-auth-error');
  var unlockBtn = $('#btn-partner-unlock');
  var recoverBtn = $('#btn-partner-recover');

  function openPwModal(customDesc) {
    if (!pwModal) return;
    if (pwModalDesc && customDesc) pwModalDesc.textContent = customDesc;
    if (pwChangeMsg) { pwChangeMsg.style.color = '#ea1917'; pwChangeMsg.textContent = ''; }
    if (newPwInput) newPwInput.value = '';
    if (newPw2Input) newPw2Input.value = '';
    pwModal.hidden = false;
    pwModal.style.display = 'flex';
    if (newPwInput) newPwInput.focus();
  }
  function closePwModal() {
    if (pwModal) { pwModal.hidden = true; pwModal.style.display = 'none'; }
  }

  function setAuthView(ok) {
    unlocked = !!ok;
    if (authGate) authGate.hidden = unlocked;
    if (partnerMain) partnerMain.hidden = !unlocked;
    if (partnerWho) partnerWho.hidden = !unlocked;
    if (changePwBtn) changePwBtn.hidden = !unlocked;
    if (lockBtn) lockBtn.hidden = !unlocked;
  }

  function unlockAndBoot() {
    setAuthView(true);
    if (!pollTimer) pollTimer = setInterval(refresh, 15000);
    return refresh();
  }

  function lockPartner() {
    if (D.api && typeof D.api.signOutAdmin === 'function') D.api.signOutAdmin();
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    state.orders = [];
    state.contracts = [];
    state.affiliateSales = [];
    ['#kpis', '#inbox', '#acc-table tbody', '#pi-table tbody', '#pi-table tfoot', '#qr-table tbody', '#affiliate-table tbody', '#affiliate-table tfoot'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.innerHTML = '';
    });
    setAuthView(false);
    if (pwInput) { pwInput.value = ''; pwInput.type = 'password'; }
    if (pwToggleBtn) { pwToggleBtn.textContent = '표시'; pwToggleBtn.setAttribute('aria-pressed', 'false'); }
    if (emailInput) emailInput.focus();
  }

  if (pwToggleBtn && pwInput) {
    pwToggleBtn.addEventListener('click', function () {
      var show = pwInput.type === 'password';
      pwInput.type = show ? 'text' : 'password';
      pwToggleBtn.textContent = show ? '숨김' : '표시';
      pwToggleBtn.setAttribute('aria-pressed', String(show));
    });
  }

  if (authForm && emailInput && pwInput) {
    authForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = (emailInput.value || '').trim();
      var val = pwInput.value || '';
      if (authErr) { authErr.style.color = ''; authErr.textContent = ''; }
      if (!email || !val) {
        if (authErr) authErr.textContent = '승인된 이메일과 비밀번호를 모두 입력해 주세요.';
        (email ? pwInput : emailInput).focus();
        return;
      }
      if (!D.api || typeof D.api.signInAdmin !== 'function') {
        if (authErr) authErr.textContent = '인증 모듈을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.';
        return;
      }
      if (unlockBtn) { unlockBtn.disabled = true; unlockBtn.textContent = '보안 인증 중...'; }
      D.api.signInAdmin(email, val).then(function () {
        pwInput.value = '';
        return unlockAndBoot();
      }).catch(function (err) {
        if (authErr) authErr.textContent = '인증 실패: ' + (err && err.message ? err.message : '이메일 또는 비밀번호를 확인해 주세요.');
        pwInput.focus();
        pwInput.select();
      }).finally(function () {
        if (unlockBtn) { unlockBtn.disabled = false; unlockBtn.textContent = '총판 보안 로그인'; }
      });
    });
  }

  var findEmailBtn = $('#btn-partner-find-email');
  var findEmailBox = $('#partner-find-email-box');
  var findPhoneInput = $('#partner-find-phone');
  var findSubmitBtn = $('#btn-partner-find-submit');
  var findEmailRes = $('#partner-find-email-res');
  if (findEmailBtn && findEmailBox) {
    findEmailBtn.addEventListener('click', function () {
      findEmailBox.hidden = !findEmailBox.hidden;
      if (!findEmailBox.hidden && findPhoneInput) findPhoneInput.focus();
    });
  }
  if (findSubmitBtn && findPhoneInput) {
    findSubmitBtn.addEventListener('click', function () {
      var ph = (findPhoneInput.value || '').trim();
      if (findEmailRes) { findEmailRes.style.color = '#ea1917'; findEmailRes.textContent = ''; }
      if (!ph) {
        if (findEmailRes) findEmailRes.textContent = '등록된 휴대폰 번호를 입력해 주세요.';
        findPhoneInput.focus();
        return;
      }
      findSubmitBtn.disabled = true;
      findSubmitBtn.textContent = '조회 중...';
      D.api.findAccountEmailByPhone(ph).then(function (data) {
        if (data && data.found && Array.isArray(data.accounts) && data.accounts.length) {
          if (findEmailRes) {
            findEmailRes.style.color = '#0f766e';
            findEmailRes.textContent = '✓ 등록 계정: ' + data.accounts.map(function (a) {
              return a.name + ' (' + a.masked_email + ')';
            }).join(' / ');
          }
        } else {
          if (findEmailRes) {
            findEmailRes.style.color = '#ea1917';
            findEmailRes.textContent = '일치하는 등록 계정이 없습니다. 본사(1661-0783)로 문의해 주세요.';
          }
        }
      }).catch(function (err) {
        if (findEmailRes) {
          findEmailRes.style.color = '#ea1917';
          findEmailRes.textContent = '조회 오류: ' + (err && err.message ? err.message : '잠시 후 다시 시도해 주세요.');
        }
      }).finally(function () {
        findSubmitBtn.disabled = false;
        findSubmitBtn.textContent = '이메일 조회';
      });
    });
  }

  if (recoverBtn) {
    recoverBtn.addEventListener('click', function () {
      var em = emailInput ? (emailInput.value || '').trim() : '';
      if (!em) {
        if (authErr) { authErr.style.color = ''; authErr.textContent = '먼저 위 이메일 칸에 등록된 이메일 주소를 입력한 뒤 눌러주세요.'; }
        if (emailInput) emailInput.focus();
        return;
      }
      recoverBtn.disabled = true;
      recoverBtn.textContent = '메일 발송 중...';
      D.api.requestAdminPasswordReset(em).then(function () {
        if (authErr) {
          authErr.style.color = '#0f766e';
          authErr.textContent = '✓ ' + em + ' 주소로 비밀번호 재설정 링크를 발송했습니다. 메일함을 확인해 주세요.';
        }
      }).catch(function (err) {
        if (authErr) {
          authErr.style.color = '';
          authErr.textContent = '발송 실패: ' + (err && err.message ? err.message : '이메일을 확인해 주세요.');
        }
      }).finally(function () {
        recoverBtn.disabled = false;
        recoverBtn.textContent = '비밀번호 재설정 메일 받기';
      });
    });
  }

  if (changePwBtn) {
    changePwBtn.addEventListener('click', function () {
      openPwModal('임시 비밀번호로 접속하셨거나 비밀번호를 바꾸시려면 새 비밀번호(6자 이상)를 입력해 주세요.');
    });
  }
  if (pwCancelBtn) {
    pwCancelBtn.addEventListener('click', closePwModal);
  }
  if (pwChangeForm) {
    pwChangeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var p1 = newPwInput ? newPwInput.value : '';
      var p2 = newPw2Input ? newPw2Input.value : '';
      if (pwChangeMsg) { pwChangeMsg.style.color = '#ea1917'; pwChangeMsg.textContent = ''; }
      if (p1.length < 6) {
        if (pwChangeMsg) pwChangeMsg.textContent = '새 비밀번호는 6자 이상 입력해 주세요.';
        if (newPwInput) newPwInput.focus();
        return;
      }
      if (p1 !== p2) {
        if (pwChangeMsg) pwChangeMsg.textContent = '새 비밀번호와 확인 입력이 일치하지 않습니다.';
        if (newPw2Input) newPw2Input.focus();
        return;
      }
      if (pwSaveBtn) { pwSaveBtn.disabled = true; pwSaveBtn.textContent = '저장 중...'; }
      D.api.updateAdminPassword(p1).then(function () {
        if (pwChangeMsg) {
          pwChangeMsg.style.color = '#0f766e';
          pwChangeMsg.textContent = '✓ 새 비밀번호로 안전하게 변경되었습니다!';
        }
        toast('비밀번호가 변경되었습니다.');
        setTimeout(closePwModal, 900);
      }).catch(function (err) {
        if (pwChangeMsg) pwChangeMsg.textContent = '변경 실패: ' + (err && err.message ? err.message : '다시 시도해 주세요.');
      }).finally(function () {
        if (pwSaveBtn) { pwSaveBtn.disabled = false; pwSaveBtn.textContent = '새 비밀번호 저장'; }
      });
    });
  }

  if (lockBtn) {
    lockBtn.addEventListener('click', function () {
      closePwModal();
      lockPartner();
      toast('총판 대시보드가 로그아웃(잠금) 처리되었습니다.');
    });
  }

  // 실시간: 본사/고객 탭 또는 다른 기기 변경 시 즉시 갱신 (인증 상태에서만)
  window.addEventListener('storage', function (e) { if (unlocked && e.key && e.key.indexOf('dr119_') === 0) refresh(); });
  document.addEventListener('visibilitychange', function () { if (unlocked && !document.hidden) refresh(); });

  var recoveryInfo = (D.api && typeof D.api.consumeRecoveryHash === 'function') ? D.api.consumeRecoveryHash() : null;
  var savedSess = (D.api && typeof D.api.getAdminSession === 'function') ? D.api.getAdminSession() : null;
  if (recoveryInfo && recoveryInfo.session) {
    unlockAndBoot();
    openPwModal('이메일 재설정 링크로 인증되었습니다. 지금 원하시는 새 비밀번호(6자 이상)를 입력해 저장해 주세요.');
  } else if (savedSess && savedSess.access_token) {
    unlockAndBoot();
  } else {
    setAuthView(false);
  }
  window.__DR119_PARTNER__ = { state: state, refresh: refresh, lock: lockPartner };
})();
