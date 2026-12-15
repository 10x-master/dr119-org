/*!
 * Dr.119 Core — 공통 비즈니스 로직 + Supabase / Mock API 계층
 * ------------------------------------------------------------------
 * - 순수 함수(계산/귀속/정산/CSV)는 DOM 의존성이 없어 Node에서 단위 테스트 가능.
 * - 배포 환경에서는 Supabase PostgREST API를 사용하고, Node 및 127.0.0.1 E2E
 *   테스트 환경에서는 localStorage Mock을 사용한다. (모든 메서드는 Promise 반환)
 */
(function (root, factory) {
  'use strict';
  var lib = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = lib;
  else root.Dr119 = lib;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  /* ================================================================
   * 1. 상수
   * ================================================================ */
  var SUPABASE_URL = 'https://acpibgztyugrcdrpiiuk.supabase.co';
  var SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFjcGliZ3p0eXVncmNkcnBpaXVrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ2NzQwMTcsImV4cCI6MjExMDI1MDAxN30._CJvLsBUjElopRVhDAKioa8Yj9GAOj1tsAfsvNXdgW4';

  /** 고객 결제 총액 (화물비 + 설치비 정액) — 변경 금지 */
  var FIXED_PRICE = 400000;

  var SERVICE_TYPES = {
    DOCTOR_VISIT: {
      code: 'DOCTOR_VISIT',
      label: '전문 닥터 방문 설치 (정액 40만 원)',
      fixed_price: FIXED_PRICE,
      freight_payment: 'INCLUDED' // 화물비 정액에 포함
    },
    SELF_PICKUP: {
      code: 'SELF_PICKUP',
      label: '직접 수령 (본인 설치 및 폐기, 화물비 착불)',
      fixed_price: 0,
      freight_payment: 'COD' // 화물비 착불 (고객 → 화물사 직접 지불)
    }
  };

  var ORDER_STATUS = {
    RECEIVED: '접수',
    CONFIRMED: '공임 확정·배차',
    COMPLETED: '설치 완료',
    SHIPPED: '발송 완료',
    CANCELLED: '취소'
  };

  /** 본사 직영 (agent_id 없음/미등록) — 총판 정산 대상 아님 */
  var HQ_ID = 'HQ';

  var KEYS = {
    ORDERS: 'dr119_orders',
    PARTNERS: 'dr119_partners',
    MARGINS: 'dr119_margins',
    CONTRACTS: 'dr119_contracts',
    PENALTIES: 'dr119_penalties',
    PRODUCTS: 'dr119_products',
    AFFILIATE_SALES: 'dr119_affiliate_sales',
    AUCTIONS: 'dr119_auctions',
    AUCTION_DEALERS: 'dr119_auction_dealers',
    AUCTION_BIDS: 'dr119_auction_bids',
    PARTNER_EVALUATIONS: 'dr119_partner_evaluations',
    FLOOR_PLANS: 'dr119_floor_plans',
    ATTRIBUTION: 'dr119_attribution' // 고객 브라우저의 First-touch 귀속 정보
  };

  /* ================================================================
   * 2. QR 파라미터 추적 (First-touch Attribution)
   * ================================================================ */

  /** agent_id 정규화: 영문 대문자/숫자/_/- 2~32자만 허용. 그 외 null */
  function sanitizeAgentId(raw) {
    if (raw === null || raw === undefined) return null;
    var v = String(raw).trim().toUpperCase();
    return /^[A-Z0-9_-]{2,32}$/.test(v) ? v : null;
  }

  /** URL 쿼리스트링에서 agent_id / ref / code 파싱 */
  function parseAgentId(search) {
    try {
      var params = new URLSearchParams(search || '');
      return sanitizeAgentId(params.get('agent_id') || params.get('ref') || params.get('code'));
    } catch (e) {
      return null;
    }
  }

  /**
   * First-touch 귀속 결정.
   * - 이미 유효한 귀속 정보가 있으면 이후 다른 agent_id로 접속해도 절대 덮어쓰지 않는다(Lock-in).
   * - 귀속 정보가 없고 이번 접속에 유효한 agent_id가 있으면 최초 귀속으로 기록한다.
   * @returns {{agent_id:string|null, first_touch_at:string|null, landing_url:string|null, is_new:boolean}}
   */
  function resolveFirstTouch(stored, incomingAgentId, nowIso, landingUrl) {
    if (stored && sanitizeAgentId(stored.agent_id)) {
      return {
        agent_id: sanitizeAgentId(stored.agent_id),
        first_touch_at: stored.first_touch_at || null,
        landing_url: stored.landing_url || null,
        is_new: false
      };
    }
    var incoming = sanitizeAgentId(incomingAgentId);
    if (incoming) {
      return { agent_id: incoming, first_touch_at: nowIso, landing_url: landingUrl || null, is_new: true };
    }
    return { agent_id: null, first_touch_at: null, landing_url: null, is_new: false };
  }

  /* ================================================================
   * 3. 40만 원 정액제 배분 계산기
   *    설치 공임비 = 400,000 − 실제 발생 화물비
   * ================================================================ */
  function calcLaborFee(freightCost) {
    var f = typeof freightCost === 'string' ? Number(freightCost.replace(/[,\s원]/g, '')) : Number(freightCost);
    if (freightCost === '' || freightCost === null || freightCost === undefined || !Number.isFinite(f)) {
      throw new Error('화물비를 숫자로 입력해 주세요.');
    }
    if (!Number.isInteger(f)) throw new Error('화물비는 원 단위 정수여야 합니다.');
    if (f < 0) throw new Error('화물비는 0원 이상이어야 합니다.');
    if (f > FIXED_PRICE) throw new Error('화물비는 정액 ' + formatKRW(FIXED_PRICE) + '을 초과할 수 없습니다.');
    return {
      fixed_price: FIXED_PRICE,
      freight_cost: f,
      labor_fee: FIXED_PRICE - f
    };
  }

  /* ================================================================
   * 4. 정산 (B2B 총판 Split Settlement)
   * ================================================================ */

  /** ISO 시각 → 한국시간(KST) 기준 'YYYY-MM' */
  function monthKey(iso) {
    var t = Date.parse(iso);
    if (!Number.isFinite(t)) return null;
    return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 7);
  }

  function currentMonthKey() {
    return monthKey(new Date().toISOString());
  }

  /** agent_id → 소속 총판 ID (미등록/없음 → HQ) */
  function distributorOfAgent(partners, agentId) {
    if (!agentId || !partners) return HQ_ID;
    var a = (partners.agents || []).find(function (x) { return x.agent_id === agentId; });
    return a ? a.distributor_id : HQ_ID;
  }

  function agentsOfDistributor(partners, distributorId) {
    return (partners.agents || []).filter(function (a) { return a.distributor_id === distributorId; });
  }

  /** 해당 월에 정산 대상인 '확정된 방문설치 오더' 여부 */
  function isBillableOrder(order, month) {
    return !!(order &&
      order.service && order.service.type === 'DOCTOR_VISIT' &&
      order.settlement && (order.status === 'CONFIRMED' || order.status === 'COMPLETED') &&
      monthKey(order.settlement.confirmed_at) === month);
  }

  function isContractActive(c, month) {
    if (!c || c.status === 'CANCELLED') return false;
    if (c.start_month && c.start_month > month) return false;
    if (c.end_month && c.end_month < month) return false;
    return true;
  }

  /**
   * 부가(크로스셀링) 수수료 라인 계산.
   * 계약의 귀속 총판 = 계약 agent_id(식당 최초 유입 QR)의 소속 총판.
   */
  function computeCommissionLines(contracts, margins, partners, month) {
    var byId = {};
    (margins || []).forEach(function (m) { byId[m.id] = m; });
    return (contracts || []).filter(function (c) { return isContractActive(c, month); }).map(function (c) {
      var m = byId[c.item_id];
      var pct = m ? Number(m.share_pct) || 0 : 0;
      var amount = Number(c.monthly_amount) || 0;
      return {
        contract_id: c.contract_id,
        item_id: c.item_id,
        item_name: m ? m.name : c.item_id,
        customer_phone: c.customer_phone,
        agent_id: c.agent_id,
        distributor_id: distributorOfAgent(partners, c.agent_id),
        monthly_amount: amount,
        share_pct: pct,
        commission: Math.floor(amount * pct / 100)
      };
    });
  }

  /**
   * 월간 총판별 정산표.
   * 지급 예정금 = 설치 공임비 합계 + 부가 수수료 합계 − 본사 차감액
   * (하위 닥터 정산은 총판 몫이므로 시스템에서 다루지 않음)
   */
  function computeBilling(input) {
    var orders = input.orders || [];
    var partners = input.partners || { distributors: [], agents: [] };
    var month = input.month;
    var penalties = (input.penalties && input.penalties[month]) || {};
    var commissionLines = computeCommissionLines(input.contracts, input.margins, partners, month);

    return (partners.distributors || []).map(function (d) {
      var myOrders = orders.filter(function (o) {
        return isBillableOrder(o, month) && o.assigned_distributor_id === d.id;
      });
      var myComm = commissionLines.filter(function (l) { return l.distributor_id === d.id; });
      var labor = myOrders.reduce(function (s, o) { return s + o.settlement.labor_fee; }, 0);
      var freight = myOrders.reduce(function (s, o) { return s + o.settlement.freight_cost; }, 0);
      var commission = myComm.reduce(function (s, l) { return s + l.commission; }, 0);
      var pen = penalties[d.id] || {};
      var penaltyAmount = Math.abs(Number(pen.amount) || 0);
      return {
        month: month,
        distributor_id: d.id,
        distributor_name: d.name,
        biz_no: d.biz_no || '',
        region: d.region || '',
        order_count: myOrders.length,
        gross_sales: myOrders.length * FIXED_PRICE,
        freight_total: freight,
        labor_total: labor,
        commission_total: commission,
        penalty: penaltyAmount,
        penalty_memo: pen.memo || '',
        payout: labor + commission - penaltyAmount,
        order_ids: myOrders.map(function (o) { return o.order_id; }),
        commission_lines: myComm
      };
    });
  }

  /* ================================================================
   * 5. CSV (엑셀 호환: UTF-8 BOM, CRLF)
   * ================================================================ */
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    // CSV 인젝션 방지 (엑셀 수식 실행 차단)
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(headers, rows) {
    var lines = [headers.map(csvCell).join(',')];
    rows.forEach(function (r) { lines.push(r.map(csvCell).join(',')); });
    return '\uFEFF' + lines.join('\r\n');
  }

  /** 세금계산서용 정산 CSV. 지급예정금은 부가세 포함 금액으로 간주하여 공급가액/세액 분리 */
  function billingToCSV(rows) {
    var headers = ['정산월', '총판ID', '총판명', '사업자등록번호', '지역', '설치건수',
      '고객결제총액', '화물비합계', '설치공임비합계', '부가수수료합계', '차감액', '지급예정금',
      '공급가액', '세액', '차감사유'];
    var data = rows.map(function (r) {
      var supply = Math.round(r.payout / 1.1);
      return [r.month, r.distributor_id, r.distributor_name, r.biz_no, r.region, r.order_count,
        r.gross_sales, r.freight_total, r.labor_total, r.commission_total, -r.penalty, r.payout,
        supply, r.payout - supply, r.penalty_memo];
    });
    return toCSV(headers, data);
  }

  /* ================================================================
   * 6. 유틸
   * ================================================================ */
  function formatKRW(n) {
    var v = Number(n) || 0;
    return (v < 0 ? '-' : '') + Math.abs(v).toLocaleString('ko-KR') + '원';
  }

  /** 휴대폰/유선 번호 정규화 → '010-1234-5678' 형태, 유효하지 않으면 null */
  function normalizePhone(raw) {
    var d = String(raw || '').replace(/\D/g, '');
    if (/^01[016789]\d{7,8}$/.test(d)) {
      return d.length === 10 ? d.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') : d.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3');
    }
    if (/^02\d{7,8}$/.test(d)) {
      return d.length === 9 ? d.replace(/(\d{2})(\d{3})(\d{4})/, '$1-$2-$3') : d.replace(/(\d{2})(\d{4})(\d{4})/, '$1-$2-$3');
    }
    if (/^0[3-6]\d\d{7,8}$/.test(d)) {
      return d.length === 10 ? d.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') : d.replace(/(\d{3})(\d{4})(\d{4})/, '$1-$2-$3');
    }
    return null;
  }

  function generateOrderId(now) {
    var d = now || new Date();
    var ymd = new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
    var rnd = Math.random().toString(36).slice(2, 7).toUpperCase();
    return 'DR-' + ymd + '-' + rnd;
  }

  function escapeHTML(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* ================================================================
   * 7. 시드 데이터 (데모용 — 실제 운영 시 백엔드 마스터 데이터로 대체)
   * ================================================================ */
  var SEED_PARTNERS = {
    distributors: [
      { id: 'DIST_SEOUL', name: '서울 총판', region: '서울', biz_no: '' },
      { id: 'DIST_GYEONGGI', name: '경기 총판', region: '경기', biz_no: '' },
      { id: 'DIST_BUSAN', name: '부산 총판', region: '부산', biz_no: '' }
    ],
    agents: [
      { agent_id: 'SEOUL_01', name: '서울 총판 직영', role: 'DISTRIBUTOR', distributor_id: 'DIST_SEOUL' },
      { agent_id: 'SEOUL_02', name: '서울 닥터 A', role: 'DOCTOR', distributor_id: 'DIST_SEOUL' },
      { agent_id: 'GYEONGGI_01', name: '경기 총판 직영', role: 'DISTRIBUTOR', distributor_id: 'DIST_GYEONGGI' },
      { agent_id: 'BUSAN_01', name: '부산 총판 직영', role: 'DISTRIBUTOR', distributor_id: 'DIST_BUSAN' }
    ]
  };

  var SEED_MARGINS = [
    { id: 'SUBSCRIPTION', name: '세척기 정기 구독(케어)', share_pct: 30 },
    { id: 'INSURANCE', name: '영업배상 보험', share_pct: 20 },
    { id: 'WATER_PURIFIER', name: '정수기 렌탈', share_pct: 15 }
  ];

  // 더미 데이터 전면 제거 (실데이터만 사용)
  var SEED_PRODUCTS = [];
  var SEED_AFFILIATE_SALES = [];
  var SEED_AUCTION_DEALERS = [];
  var SEED_AUCTIONS = [];
  var SEED_AUCTION_BIDS = [];

  /* ================================================================
   * 8. API 계층 (배포: Supabase PostgreSQL REST / 로컬·테스트: localStorage Mock)
   * ================================================================ */
  var storage = (function () {
    try { if (root.localStorage) return root.localStorage; } catch (e) { /* 접근 불가 */ }
    var mem = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
      setItem: function (k, v) { mem[k] = String(v); },
      removeItem: function (k) { delete mem[k]; }
    };
  })();

  function read(key, fallback) {
    try {
      var raw = storage.getItem(key);
      return raw === null ? clone(fallback) : JSON.parse(raw);
    } catch (e) {
      return clone(fallback);
    }
  }
  function write(key, value) { storage.setItem(key, JSON.stringify(value)); return value; }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }

  // 기존 브라우저 localStorage에 남아 있는 구버전 더미 데이터 1회 자동 정리
  (function purgeLegacyDummyData() {
    try {
      if (storage.getItem('dr119_dummy_purged_v1') === '1') return;
      var strip = function (key, pred) {
        var raw = storage.getItem(key);
        if (!raw) return;
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) storage.setItem(key, JSON.stringify(arr.filter(pred)));
      };
      strip(KEYS.AUCTIONS, function (a) { return a && !/^AUC-202611-\d{3}$/.test(a.auction_id || ''); });
      strip(KEYS.AUCTION_BIDS, function (b) { return b && !/^BID-202611-\d{3}-/.test(b.bid_id || ''); });
      strip(KEYS.AUCTION_DEALERS, function (d) { return d && !/^DL_0[1-6]$/.test(d.dealer_id || ''); });
      strip(KEYS.PRODUCTS, function (p) { return p && !/^PROD_(REBORN_1000|DETERGENT_BULK|NEW_1200)$/.test(p.id || ''); });
      strip(KEYS.AFFILIATE_SALES, function (s) { return s && !/^AFF-202611-00[12]$/.test(s.sale_id || ''); });
      storage.setItem('dr119_dummy_purged_v1', '1');
    } catch (e) {}
  })();

  /** 연락처 마스킹 (010-1234-5678 → 010-****-5678) */
  function maskPhoneNumber(phone) {
    var norm = normalizePhone(phone) || String(phone || '').trim();
    if (!norm) return '010-****-****';
    return norm.replace(/^(\d{2,3})-(\d{3,4})-(\d{4})$/, '$1-****-$3');
  }

  /** 업체 구분별 기본 입찰 허용 분야 */
  function defaultAllowedCategories(dealerType) {
    if (dealerType === 'INTERIOR') return ['INTERIOR', 'FACILITY'];
    if (dealerType === 'FACILITY') return ['FACILITY'];
    if (dealerType === 'MANUFACTURER') return ['EQUIPMENT', 'SUPPLIES'];
    return ['EQUIPMENT', 'SUPPLIES'];
  }

  /** 파트너 100점 정량 평가 → 자동 등급(S/A/B/C) 및 자동 정지 판정 */
  function computePartnerGrade(totalScore, penaltyStrikes) {
    var score = Number(totalScore) || 0;
    var strikes = Number(penaltyStrikes) || 0;
    if (strikes >= 2 || score < 60) {
      return { grade: 'C', label: 'C등급 (자동 정지)', autoSuspend: true };
    }
    if (score >= 90) return { grade: 'S', label: 'S등급 (우수 인증)', autoSuspend: false };
    if (score >= 75) return { grade: 'A', label: 'A등급 (정상)', autoSuspend: false };
    return { grade: 'B', label: 'B등급 (주의)', autoSuspend: false };
  }

  /** 고객 조회용 6자리 간편 비밀번호 해시 (평문 저장 방지) */
  function hashCustomerPin(pin) {
    var clean = String(pin == null ? '' : pin).replace(/[^0-9]/g, '');
    if (!clean) return null;
    return sha256Hex('dr119-cust-pin:' + clean);
  }

  /** 저장소용 경량 사본 (원본 미디어 data_url 제거, 썸네일만 유지) */
  function toStoredOrder(payload, partners) {
    var o = clone(payload);
    var now = new Date();
    o.order_id = o.order_id || generateOrderId(now);
    o.created_at = o.created_at || now.toISOString();
    o.media = (o.media || []).map(function (m) {
      return { name: m.name, type: m.type, size: m.size, thumb_url: m.thumb_url || null };
    });
    o.status = 'RECEIVED';
    o.settlement = null;
    o.assigned_distributor_id = distributorOfAgent(partners, o.attribution && o.attribution.agent_id);
    var initialEntry = { at: o.created_at, status: 'RECEIVED', by: 'CUSTOMER' };
    if (o.customer && o.customer.region) initialEntry.region = String(o.customer.region).slice(0, 120);
    if (o.customer && o.customer.note) initialEntry.note = String(o.customer.note).slice(0, 500);
    if (o.customer && o.customer.auth_provider) initialEntry.auth_provider = String(o.customer.auth_provider).slice(0, 40);
    if (o.customer && o.customer.pin) {
      var hashed = hashCustomerPin(o.customer.pin);
      if (hashed) {
        o.customer.pin_hash = hashed;
        initialEntry.pin_hash = hashed;
      }
      delete o.customer.pin;
    } else if (o.customer && o.customer.pin_hash) {
      initialEntry.pin_hash = String(o.customer.pin_hash);
    }
    o.history = [initialEntry];
    return o;
  }

  /** 프론트엔드 주문 객체 → public.orders DB 행 변환 */
  function orderToRow(o) {
    var svc = o.service || {};
    var attr = o.attribution || {};
    var set = o.settlement || null;
    return {
      order_id: o.order_id,
      created_at: o.created_at,
      customer_phone: o.customer ? o.customer.phone : '',
      service_type: svc.type,
      fixed_price: Number(svc.fixed_price) || 0,
      freight_payment: svc.freight_payment || (svc.type === 'DOCTOR_VISIT' ? 'INCLUDED' : 'COD'),
      agent_id: sanitizeAgentId(attr.agent_id),
      first_touch_at: attr.first_touch_at || null,
      landing_url: attr.landing_url || null,
      assigned_distributor_id: o.assigned_distributor_id || HQ_ID,
      status: o.status || 'RECEIVED',
      freight_cost: set ? set.freight_cost : null,
      labor_fee: set ? set.labor_fee : null,
      confirmed_at: set ? (set.confirmed_at || null) : null,
      media: o.media || [],
      history: o.history || [],
      consultation: o.consultation || {}
    };
  }

  /** public.orders DB 행 → 프론트엔드 주문 객체 변환 */
  function rowToOrder(r) {
    var svc = SERVICE_TYPES[r.service_type] || {
      code: r.service_type,
      label: r.service_type,
      fixed_price: Number(r.fixed_price) || 0,
      freight_payment: r.freight_payment || 'COD'
    };
    var hasSettlement = r.freight_cost !== null && r.freight_cost !== undefined &&
      r.labor_fee !== null && r.labor_fee !== undefined;
    var hist = Array.isArray(r.history) ? r.history : [];
    var cust = { phone: r.customer_phone };
    if (hist[0] && hist[0].region) cust.region = hist[0].region;
    if (hist[0] && hist[0].note) cust.note = hist[0].note;
    if (hist[0] && hist[0].auth_provider) cust.auth_provider = hist[0].auth_provider;
    if (hist[0] && hist[0].pin_hash) cust.pin_hash = hist[0].pin_hash;
    var out = {
      schema_version: 1,
      order_id: r.order_id,
      created_at: r.created_at,
      customer: cust,
      service: {
        type: r.service_type,
        label: svc.label,
        fixed_price: r.fixed_price !== null && r.fixed_price !== undefined ? Number(r.fixed_price) : svc.fixed_price,
        freight_payment: r.freight_payment || svc.freight_payment
      },
      attribution: {
        agent_id: r.agent_id || null,
        model: 'FIRST_TOUCH',
        first_touch_at: r.first_touch_at || null,
        landing_url: r.landing_url || null
      },
      assigned_distributor_id: r.assigned_distributor_id || HQ_ID,
      status: r.status || 'RECEIVED',
      settlement: hasSettlement ? {
        fixed_price: Number(r.fixed_price) || FIXED_PRICE,
        freight_cost: Number(r.freight_cost),
        labor_fee: Number(r.labor_fee),
        confirmed_at: r.confirmed_at || null,
        confirmed_by: 'HQ_ADMIN'
      } : null,
      media: Array.isArray(r.media) ? r.media : [],
      history: hist
    };
    if (r.consultation && typeof r.consultation === 'object' && Object.keys(r.consultation).length) {
      out.consultation = r.consultation;
      out.consultation_status = r.consultation.consulted_at ? 'COMPLETED' : 'PENDING';
    }
    return out;
  }

  /** 127.0.0.1 / localhost 로컬 E2E 및 Node 테스트에서는 Mock 사용, 배포 도메인에서는 Supabase 사용 */
  function useRemoteDB() {
    if (root && root.__DR119_USE_SUPABASE__ === true) return true;
    if (root && root.__DR119_USE_SUPABASE__ === false) return false;
    if (typeof window === 'undefined' || !root.location) return false;
    var host = root.location.hostname || '';
    if (!host || host === '127.0.0.1' || host === 'localhost') return false;
    return typeof fetch === 'function';
  }

  var SB_AUTH_SESSION_KEY = 'dr119_sb_auth_session';

  function getSbAuthSession() {
    try {
      var raw = (typeof sessionStorage !== 'undefined') ? sessionStorage.getItem(SB_AUTH_SESSION_KEY) : null;
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.access_token) return null;
      if (parsed.expires_at && Date.now() > Number(parsed.expires_at) * 1000) return null;
      return parsed;
    } catch (e) { return null; }
  }

  function setSbAuthSession(data) {
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (!data || !data.access_token) {
        sessionStorage.removeItem(SB_AUTH_SESSION_KEY);
        return;
      }
      var sess = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || '',
        expires_at: data.expires_at || (Math.floor(Date.now() / 1000) + Number(data.expires_in || 3600)),
        email: (data.user && data.user.email) ? data.user.email : (data.email || '')
      };
      sessionStorage.setItem(SB_AUTH_SESSION_KEY, JSON.stringify(sess));
    } catch (e) {}
  }

  function clearSbAuthSession() {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SB_AUTH_SESSION_KEY);
    } catch (e) {}
  }

  function sbFetch(path, options) {
    var opts = options || {};
    var cleanPath = String(path || '').replace(/^\/?(?:rest\/v1\/)?/i, '');
    var authSess = getSbAuthSession();
    var bearerToken = (authSess && authSess.access_token) ? authSess.access_token : SUPABASE_ANON_KEY;
    var headers = Object.assign({
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + bearerToken,
      'Content-Type': 'application/json'
    }, opts.headers || {});
    var reqBody = opts.body !== undefined
      ? (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body))
      : undefined;
    return fetch(SUPABASE_URL + '/rest/v1/' + cleanPath, {
      method: opts.method || 'GET',
      headers: headers,
      body: reqBody
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (txt) {
          var msg = txt;
          try { var j = JSON.parse(txt); msg = j.message || j.error || txt; } catch (e) {}
          throw new Error('Supabase API 오류 (' + res.status + '): ' + msg);
        });
      }
      if (res.status === 204) return null;
      return res.text().then(function (txt) { return txt ? JSON.parse(txt) : null; });
    });
  }

  var api = {
    // --- Supabase Auth 관리자 실서버 JWT 인증 ---
    getAdminSession: function () {
      return getSbAuthSession();
    },

    signInAdmin: function (email, password) {
      var cleanEmail = String(email || '').trim();
      var cleanPw = String(password || '');
      if (!cleanEmail || !cleanPw) {
        return Promise.reject(new Error('관리자 이메일과 비밀번호를 모두 입력해 주세요.'));
      }
      return fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: cleanEmail, password: cleanPw })
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data.access_token) {
            throw new Error(data.error_description || data.msg || data.message || '이메일 또는 비밀번호가 일치하지 않습니다.');
          }
          setSbAuthSession(data);
          return getSbAuthSession();
        });
      });
    },

    refreshAdminSession: function () {
      var sess = getSbAuthSession();
      if (!sess || !sess.refresh_token) return Promise.resolve(sess);
      var remain = Number(sess.expires_at || 0) - Math.floor(Date.now() / 1000);
      if (remain > 300) return Promise.resolve(sess);
      return fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refresh_token: sess.refresh_token })
      }).then(function (res) {
        if (!res.ok) return sess;
        return res.json().then(function (data) {
          if (data && data.access_token) setSbAuthSession(data);
          return getSbAuthSession();
        });
      }).catch(function () { return sess; });
    },

    signOutAdmin: function () {
      var sess = getSbAuthSession();
      clearSbAuthSession();
      if (sess && sess.access_token && typeof fetch === 'function') {
        return fetch(SUPABASE_URL + '/auth/v1/logout', {
          method: 'POST',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: 'Bearer ' + sess.access_token
          }
        }).catch(function () {});
      }
      return Promise.resolve();
    },

    requestAdminPasswordReset: function (email) {
      var cleanEmail = String(email || '').trim();
      if (!cleanEmail || cleanEmail.indexOf('@') < 1) {
        return Promise.reject(new Error('비밀번호 재설정 링크를 받을 관리자 이메일을 입력해 주세요.'));
      }
      var redirectTo = (typeof window !== 'undefined' && window.location)
        ? (window.location.origin + window.location.pathname)
        : 'https://www.dr119.org/admin.html';
      return fetch(SUPABASE_URL + '/auth/v1/recover', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: cleanEmail, redirect_to: redirectTo })
      }).then(function (res) {
        if (!res.ok) {
          return res.json().catch(function () { return {}; }).then(function (d) {
            throw new Error(d.msg || d.message || '재설정 메일 발송에 실패했습니다.');
          });
        }
        return { ok: true, email: cleanEmail };
      });
    },

    consumeRecoveryHash: function () {
      if (typeof window === 'undefined' || !window.location || !window.location.hash) return null;
      var raw = window.location.hash.replace(/^#/, '');
      if (!raw || raw.indexOf('access_token=') === -1) return null;
      var params = new URLSearchParams(raw);
      var accessToken = params.get('access_token');
      var refreshToken = params.get('refresh_token') || '';
      var expiresIn = Number(params.get('expires_in') || 3600);
      var type = params.get('type') || '';
      if (!accessToken) return null;
      setSbAuthSession({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: expiresIn,
        user: { email: '' }
      });
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch (e) {}
      return { isRecovery: type === 'recovery', session: getSbAuthSession() };
    },

    updateAdminPassword: function (newPassword) {
      var pw = String(newPassword || '');
      if (pw.length < 6) {
        return Promise.reject(new Error('새 비밀번호는 최소 6자 이상으로 입력해 주세요.'));
      }
      var sess = getSbAuthSession();
      if (!sess || !sess.access_token) {
        return Promise.reject(new Error('로그인 세션이 없습니다. 먼저 로그인하거나 메일의 재설정 링크로 접속해 주세요.'));
      }
      return fetch(SUPABASE_URL + '/auth/v1/user', {
        method: 'PUT',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + sess.access_token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ password: pw })
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) {
            throw new Error(data.msg || data.message || data.error_description || '비밀번호 변경에 실패했습니다.');
          }
          return { ok: true, user: data };
        });
      });
    },

    findAccountEmailByPhone: function (phone) {
      var digits = String(phone || '').replace(/[^0-9]/g, '');
      if (digits.length < 10) {
        return Promise.reject(new Error('등록된 휴대폰 번호 10~11자리를 정확히 입력해 주세요.'));
      }
      return fetch(SUPABASE_URL + '/rest/v1/rpc/find_account_email_by_phone', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ p_phone: digits })
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) {
            throw new Error(data.message || data.hint || '이메일 조회에 실패했습니다.');
          }
          return data || { found: false, accounts: [] };
        });
      });
    },

    listAdminAccounts: function () {
      if (!useRemoteDB()) return Promise.resolve([]);
      return sbFetch('admin_accounts?select=*&order=created_at.asc').then(function (rows) {
        return Array.isArray(rows) ? rows : [];
      });
    },

    saveAdminAccount: function (acc) {
      if (!acc || !acc.name || !acc.phone || !acc.email) {
        return Promise.reject(new Error('성함(업체명), 휴대폰 번호, 이메일을 모두 입력해 주세요.'));
      }
      var row = {
        role: acc.role || 'DISTRIBUTOR',
        name: String(acc.name).trim(),
        phone: String(acc.phone).trim(),
        email: String(acc.email).trim().toLowerCase(),
        memo: String(acc.memo || '').trim()
      };
      return sbFetch('admin_accounts', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: row
      }).then(function (rows) {
        return Array.isArray(rows) ? rows[0] : rows;
      });
    },

    deleteAdminAccount: function (id) {
      if (!id) return Promise.reject(new Error('삭제할 계정 ID가 없습니다.'));
      return sbFetch('admin_accounts?id=eq.' + encodeURIComponent(id), {
        method: 'DELETE'
      });
    },

    // --- 주문 ---
    submitOrder: function (payload) {
      if (useRemoteDB()) {
        return api.getPartners().then(function (partners) {
          var stored = toStoredOrder(payload, partners);
          return sbFetch('orders', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: orderToRow(stored)
          }).then(function () {
            try { var orders = read(KEYS.ORDERS, []); orders.unshift(stored); write(KEYS.ORDERS, orders); } catch (e) {}
            if (stored.customer && stored.customer.phone && api.sendNotification) {
              api.sendNotification({
                to: stored.customer.phone,
                subject: '[Dr.119 AS 접수 완료]',
                event_type: 'ORDER_CREATED',
                text: '[Dr.119 초음파 세척기 AS 접수 완료]\n접수번호: ' + stored.order_id + '\n본사 기술팀이 접수 사진을 확인 후 순차 연락드립니다.\n조회: https://dr119.org/\n대표상담: 1661-0783'
              }).catch(function () {});
            }
            return { ok: true, order_id: stored.order_id };
          });
        });
      }
      var partners = read(KEYS.PARTNERS, SEED_PARTNERS);
      var orders = read(KEYS.ORDERS, []);
      var stored = toStoredOrder(payload, partners);
      orders.unshift(stored);
      try {
        write(KEYS.ORDERS, orders);
      } catch (e) {
        return Promise.reject(new Error('로컬 저장 공간이 부족합니다. (Mock API 한계)'));
      }
      return Promise.resolve({ ok: true, order_id: stored.order_id });
    },
    listOrders: function () {
      if (useRemoteDB()) {
        return sbFetch('orders?select=*&order=created_at.desc').then(function (rows) {
          return (rows || []).map(rowToOrder);
        });
      }
      return Promise.resolve(read(KEYS.ORDERS, []));
    },
    getOrder: function (id) {
      if (useRemoteDB()) {
        return sbFetch('orders?order_id=eq.' + encodeURIComponent(id) + '&select=*').then(function (rows) {
          return rows && rows[0] ? rowToOrder(rows[0]) : null;
        });
      }
      return Promise.resolve(read(KEYS.ORDERS, []).find(function (o) { return o.order_id === id; }) || null);
    },
    /** 정액제 확정: 서버에서도 동일 공식으로 재계산(클라이언트 값 불신) */
    confirmSettlement: function (orderId, freightCost, distributorId) {
      if (useRemoteDB()) {
        return api.getOrder(orderId).then(function (o) {
          if (!o) throw new Error('주문을 찾을 수 없습니다.');
          if (o.service.type !== 'DOCTOR_VISIT') throw new Error('방문 설치 건만 공임비를 확정할 수 있습니다.');
          if (o.status === 'COMPLETED' || o.status === 'CANCELLED') throw new Error('완료/취소된 주문은 수정할 수 없습니다.');
          var calc = calcLaborFee(freightCost);
          var now = new Date().toISOString();
          var confirmedAt = (o.settlement && o.settlement.confirmed_at) || now;
          var nextHistory = (o.history || []).concat([{ at: now, status: 'CONFIRMED', by: 'HQ_ADMIN', labor_fee: calc.labor_fee }]);
          var patchBody = {
            freight_cost: calc.freight_cost,
            labor_fee: calc.labor_fee,
            confirmed_at: confirmedAt,
            status: 'CONFIRMED',
            history: nextHistory
          };
          if (distributorId) patchBody.assigned_distributor_id = distributorId;
          return sbFetch('orders?order_id=eq.' + encodeURIComponent(orderId), {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: patchBody
          }).then(function (rows) {
            return rows && rows[0] ? rowToOrder(rows[0]) : null;
          });
        });
      }
      var orders = read(KEYS.ORDERS, []);
      var o = orders.find(function (x) { return x.order_id === orderId; });
      if (!o) return Promise.reject(new Error('주문을 찾을 수 없습니다.'));
      if (o.service.type !== 'DOCTOR_VISIT') return Promise.reject(new Error('방문 설치 건만 공임비를 확정할 수 있습니다.'));
      if (o.status === 'COMPLETED' || o.status === 'CANCELLED') return Promise.reject(new Error('완료/취소된 주문은 수정할 수 없습니다.'));
      var calc;
      try { calc = calcLaborFee(freightCost); } catch (e) { return Promise.reject(e); }
      var now = new Date().toISOString();
      o.settlement = {
        fixed_price: calc.fixed_price,
        freight_cost: calc.freight_cost,
        labor_fee: calc.labor_fee,
        confirmed_at: (o.settlement && o.settlement.confirmed_at) || now,
        updated_at: now,
        confirmed_by: 'HQ_ADMIN'
      };
      if (distributorId) o.assigned_distributor_id = distributorId;
      o.status = 'CONFIRMED';
      o.history = (o.history || []).concat([{ at: now, status: 'CONFIRMED', by: 'HQ_ADMIN', labor_fee: calc.labor_fee }]);
      write(KEYS.ORDERS, orders);
      return Promise.resolve(clone(o));
    },
    updateOrderStatus: function (orderId, status, by) {
      if (!ORDER_STATUS[status]) return Promise.reject(new Error('잘못된 상태값'));
      if (useRemoteDB()) {
        return api.getOrder(orderId).then(function (o) {
          if (!o) throw new Error('주문을 찾을 수 없습니다.');
          var now = new Date().toISOString();
          var nextHistory = (o.history || []).concat([{ at: now, status: status, by: by || 'HQ_ADMIN' }]);
          return sbFetch('orders?order_id=eq.' + encodeURIComponent(orderId), {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: { status: status, history: nextHistory }
          }).then(function (rows) {
            return rows && rows[0] ? rowToOrder(rows[0]) : null;
          });
        });
      }
      var orders = read(KEYS.ORDERS, []);
      var o = orders.find(function (x) { return x.order_id === orderId; });
      if (!o) return Promise.reject(new Error('주문을 찾을 수 없습니다.'));
      var now = new Date().toISOString();
      o.status = status;
      o.history = (o.history || []).concat([{ at: now, status: status, by: by || 'HQ_ADMIN' }]);
      write(KEYS.ORDERS, orders);
      return Promise.resolve(clone(o));
    },

    // --- 파트너/마진/계약/차감 ---
    getPartners: function () {
      if (useRemoteDB()) {
        return Promise.all([
          sbFetch('distributors?select=*&order=id.asc'),
          sbFetch('agents?select=*&order=agent_id.asc')
        ]).then(function (res) {
          return { distributors: res[0] || [], agents: res[1] || [] };
        });
      }
      return Promise.resolve(read(KEYS.PARTNERS, SEED_PARTNERS));
    },
    getMargins: function () {
      if (useRemoteDB()) {
        return sbFetch('margins?select=*&order=id.asc').then(function (rows) {
          return (rows || []).map(function (m) {
            return { id: m.id, name: m.name, share_pct: Number(m.share_pct) };
          });
        });
      }
      return Promise.resolve(read(KEYS.MARGINS, SEED_MARGINS));
    },
    saveMargins: function (margins) {
      for (var i = 0; i < margins.length; i++) {
        var p = Number(margins[i].share_pct);
        if (!Number.isFinite(p) || p < 0 || p > 100) return Promise.reject(new Error('마진율은 0~100% 사이여야 합니다.'));
        if (!margins[i].id || !margins[i].name) return Promise.reject(new Error('아이템 ID와 이름은 필수입니다.'));
      }
      if (useRemoteDB()) {
        var rows = margins.map(function (m) {
          return { id: m.id, name: m.name, share_pct: Number(m.share_pct) };
        });
        var upsertPromise = rows.length
          ? sbFetch('margins?on_conflict=id', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
              body: rows
            })
          : Promise.resolve([]);
        return upsertPromise.then(function () {
          return api.getMargins();
        }).then(function (existing) {
          var keep = {};
          rows.forEach(function (r) { keep[r.id] = true; });
          var toDelete = existing.filter(function (e) { return !keep[e.id]; }).map(function (e) { return e.id; });
          if (!toDelete.length) return rows;
          return Promise.all(toDelete.map(function (id) {
            return sbFetch('margins?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
          })).then(function () { return rows; });
        });
      }
      return Promise.resolve(write(KEYS.MARGINS, margins));
    },
    getContracts: function () {
      if (useRemoteDB()) {
        return sbFetch('contracts?select=*&order=created_at.desc').then(function (rows) {
          return (rows || []).map(function (c) {
            return Object.assign({}, c, { monthly_amount: Number(c.monthly_amount) || 0 });
          });
        });
      }
      return Promise.resolve(read(KEYS.CONTRACTS, []));
    },
    addContract: function (c) {
      var rec = {
        contract_id: 'CT-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(),
        customer_phone: c.customer_phone,
        agent_id: sanitizeAgentId(c.agent_id),
        item_id: c.item_id,
        monthly_amount: Number(c.monthly_amount) || 0,
        start_month: c.start_month,
        end_month: c.end_month || null,
        status: 'ACTIVE',
        created_at: new Date().toISOString()
      };
      if (useRemoteDB()) {
        return sbFetch('contracts', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: rec
        }).then(function (rows) {
          var saved = rows && rows[0] ? rows[0] : rec;
          return Object.assign({}, saved, { monthly_amount: Number(saved.monthly_amount) || 0 });
        });
      }
      var list = read(KEYS.CONTRACTS, []);
      list.unshift(rec);
      write(KEYS.CONTRACTS, list);
      return Promise.resolve(rec);
    },
    cancelContract: function (id) {
      if (useRemoteDB()) {
        return sbFetch('contracts?contract_id=eq.' + encodeURIComponent(id), {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: { status: 'CANCELLED' }
        }).then(function (rows) {
          return rows && rows[0] ? rows[0] : null;
        });
      }
      var list = read(KEYS.CONTRACTS, []);
      var c = list.find(function (x) { return x.contract_id === id; });
      if (c) { c.status = 'CANCELLED'; write(KEYS.CONTRACTS, list); }
      return Promise.resolve(c || null);
    },
    getPenalties: function () {
      if (useRemoteDB()) {
        return sbFetch('penalties?select=*').then(function (rows) {
          var map = {};
          (rows || []).forEach(function (r) {
            map[r.month] = map[r.month] || {};
            map[r.month][r.distributor_id] = {
              amount: Number(r.amount) || 0,
              memo: r.memo || '',
              updated_at: r.updated_at || null
            };
          });
          return map;
        });
      }
      return Promise.resolve(read(KEYS.PENALTIES, {}));
    },
    setPenalty: function (month, distributorId, amount, memo) {
      var a = Math.abs(Number(amount) || 0);
      if (!Number.isInteger(a)) return Promise.reject(new Error('차감액은 원 단위 정수여야 합니다.'));
      var now = new Date().toISOString();
      if (useRemoteDB()) {
        var row = { month: month, distributor_id: distributorId, amount: a, memo: memo || '', updated_at: now };
        return sbFetch('penalties?on_conflict=month,distributor_id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: row
        }).then(function () {
          return { amount: a, memo: memo || '', updated_at: now };
        });
      }
      var all = read(KEYS.PENALTIES, {});
      all[month] = all[month] || {};
      all[month][distributorId] = { amount: a, memo: memo || '', updated_at: now };
      write(KEYS.PENALTIES, all);
      return Promise.resolve(all[month][distributorId]);
    },

    // --- 고객 측 First-touch 저장 ---
    getAttribution: function () { return read(KEYS.ATTRIBUTION, null); },
    saveAttribution: function (a) { return write(KEYS.ATTRIBUTION, a); },

    // --- 1차 전화 상담 및 정밀 진단 기록 ---
    saveConsultation: function (orderId, data) {
      if (!orderId) return Promise.reject(new Error('주문 ID가 필요합니다.'));
      var now = new Date().toISOString();
      var consultObj = {
        product_size: data.product_size || '',
        manufacturer: data.manufacturer || '',
        years_used: data.years_used || '',
        problem_detail: data.problem_detail || '',
        duration_of_issue: data.duration_of_issue || '',
        diagnostic_solution: data.diagnostic_solution || 'REBORN_400K',
        freight_quote: Number(data.freight_quote) || 0,
        quote_amount: Number(data.quote_amount) || 400000,
        notes: data.notes || '',
        consulted_at: now,
        consulted_by: data.consulted_by || 'HQ_COUNSELOR'
      };
      var histEntry = { at: now, status: 'CONSULTED', by: data.consulted_by || 'HQ_COUNSELOR', note: '1차 전화 상담 및 견적 안내 완료' };

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/orders?order_id=eq.' + encodeURIComponent(orderId) + '&select=*').then(function (rows) {
          if (!rows || !rows.length) throw new Error('주문을 찾을 수 없습니다.');
          var cur = rows[0];
          var nextHistory = (Array.isArray(cur.history) ? cur.history : []).concat([histEntry]);
          return sbFetch('/rest/v1/orders?order_id=eq.' + encodeURIComponent(orderId), {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ consultation: consultObj, history: nextHistory })
          }).then(function (updated) {
            return updated && updated[0] ? rowToOrder(updated[0]) : rowToOrder(Object.assign({}, cur, { consultation: consultObj, history: nextHistory }));
          });
        });
      }

      var orders = read(KEYS.ORDERS, []);
      var o = orders.find(function (x) { return x.order_id === orderId; });
      if (!o) return Promise.reject(new Error('주문을 찾을 수 없습니다.'));
      o.consultation = consultObj;
      o.consultation_status = 'COMPLETED';
      o.history = (o.history || []).concat([histEntry]);
      write(KEYS.ORDERS, orders);
      return Promise.resolve(clone(o));
    },

    // --- 고객 전용 수리·상담 상태 조회 (전화번호+6자리 비밀번호 또는 주문번호, 카카오 인증) ---
    getCustomerOrders: function (query, secCode, opts) {
      if (!query) return Promise.resolve([]);
      var options = opts || {};
      var q = String(query).trim();
      var qDigits = q.replace(/[^0-9]/g, '');
      var pin = String(secCode == null ? '' : secCode).replace(/[^0-9]/g, '');

      function checkMatch(o) {
        if (!o) return false;
        var storedPinHash = (o.customer && o.customer.pin_hash) || (o.history && o.history[0] && o.history[0].pin_hash) || null;

        // 1. 접수번호 정확 일치 (접수 직후 확인 또는 비밀번호 일치 시 허용)
        if (o.order_id && o.order_id.toUpperCase() === q.toUpperCase()) {
          if (options.verifiedByKakao || options.fromReceipt || !storedPinHash) return true;
          return pin.length === 6 && hashCustomerPin(pin) === storedPinHash;
        }

        // 2. 전화번호 일치 (카카오 본인 인증 완료 또는 6자리 간편 비밀번호 필수 검증)
        var pDigits = (o.customer && o.customer.phone ? String(o.customer.phone) : '').replace(/[^0-9]/g, '');
        if (qDigits.length >= 8 && pDigits === qDigits) {
          if (options.verifiedByKakao === true) return true;
          if (!pin) return false;
          if (storedPinHash) {
            return pin.length === 6 && hashCustomerPin(pin) === storedPinHash;
          }
          // 기존(구버전) 접수건 호환: 핀 해시가 없는 레거시 주문만 뒷 4자리 허용
          return pin === pDigits.slice(-4);
        }
        return false;
      }

      if (useRemoteDB()) {
        return api.listOrders().then(function (orders) {
          return (orders || []).filter(checkMatch).map(clone);
        });
      }

      var orders = read(KEYS.ORDERS, []);
      return Promise.resolve(orders.filter(checkMatch).map(clone));
    },

    getCustomerOrder: function (query, secCode, opts) {
      return api.getCustomerOrders(query, secCode, opts).then(function (list) {
        return list && list.length ? list[0] : null;
      });
    },

    // --- 입점/제휴사 등록 상품 관리 ---
    getProducts: function () {
      var local = read(KEYS.PRODUCTS, SEED_PRODUCTS);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/products?select=*&order=created_at.desc').then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          write(KEYS.PRODUCTS, list);
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },
    saveProduct: function (prod) {
      if (!prod.name || !prod.vendor_name || !prod.price) {
        return Promise.reject(new Error('상품명, 제휴사명, 가격은 필수입니다.'));
      }
      var list = read(KEYS.PRODUCTS, SEED_PRODUCTS);
      var item = {
        id: prod.id || ('PROD-' + Date.now().toString(36).toUpperCase()),
        vendor_name: String(prod.vendor_name).trim(),
        name: String(prod.name).trim(),
        category: prod.category || 'ULTRASONIC_REBORN',
        price: Number(prod.price) || 0,
        supply_price: Number(prod.supply_price) || 0,
        partner_share_pct: Number(prod.partner_share_pct) || 10,
        specs: String(prod.specs || '').trim(),
        description: String(prod.description || '').trim(),
        image_url: prod.image_url || 'icons/dr119-mascot-icon.png',
        status: prod.status || 'ACTIVE',
        created_at: prod.created_at || new Date().toISOString()
      };
      var idx = list.findIndex(function (x) { return x.id === item.id; });
      if (idx >= 0) list[idx] = item;
      else list.unshift(item);
      write(KEYS.PRODUCTS, list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/products?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
          body: JSON.stringify(item)
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : item; }).catch(function () { return item; });
      }
      return Promise.resolve(item);
    },

    deleteProduct: function (id) {
      if (!id) return Promise.reject(new Error('삭제할 상품 ID가 필요합니다.'));
      var list = read(KEYS.PRODUCTS, SEED_PRODUCTS).filter(function (x) { return x.id !== id; });
      write(KEYS.PRODUCTS, list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/products?id=eq.' + encodeURIComponent(id), {
          method: 'DELETE'
        }).then(function () { return { ok: true, id: id }; }).catch(function () { return { ok: true, id: id }; });
      }
      return Promise.resolve({ ok: true, id: id });
    },

    // --- QR 영업자 1년간 수익 배분 추적 ---
    getAffiliateSales: function (agentId) {
      var aid = agentId ? sanitizeAgentId(agentId) : null;
      var local = read(KEYS.AFFILIATE_SALES, SEED_AFFILIATE_SALES);
      if (useRemoteDB()) {
        var qs = aid ? ('?agent_id=eq.' + encodeURIComponent(aid) + '&select=*&order=created_at.desc') : '?select=*&order=created_at.desc';
        return sbFetch('/rest/v1/affiliate_sales' + qs).then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          if (!aid) write(KEYS.AFFILIATE_SALES, list);
          return list;
        }).catch(function () {
          return aid ? local.filter(function (s) { return s.agent_id === aid; }) : local;
        });
      }
      if (!aid) return Promise.resolve(local);
      return Promise.resolve(local.filter(function (s) { return s.agent_id === aid; }));
    },
    recordAffiliateSale: function (sale) {
      if (!sale.agent_id || !sale.customer_phone || !sale.product_name) {
        return Promise.reject(new Error('영업자 ID, 고객 연락처, 상품명은 필수입니다.'));
      }
      var all = read(KEYS.AFFILIATE_SALES, SEED_AFFILIATE_SALES);
      var now = new Date();
      var oneYearLater = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
      var amount = Number(sale.sale_amount) || 0;
      var rate = Number(sale.commission_rate) || 10;
      var comm = Math.round(amount * (rate / 100));
      var rec = {
        sale_id: 'AFF-' + Date.now().toString(36).toUpperCase(),
        agent_id: sanitizeAgentId(sale.agent_id),
        customer_phone: normalizePhone(sale.customer_phone) || sale.customer_phone,
        product_id: sale.product_id || null,
        product_name: sale.product_name,
        sale_amount: amount,
        commission_rate: rate,
        commission_amount: comm,
        valid_until: oneYearLater,
        status: 'ACCUMULATED',
        created_at: now.toISOString()
      };
      all.unshift(rec);
      write(KEYS.AFFILIATE_SALES, all);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/affiliate_sales', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(rec)
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : rec; }).catch(function () { return rec; });
      }
      return Promise.resolve(rec);
    },

    // --- 주방용품·설비·인테리어 역경매 시스템 (공급사 승인제 + 6자리 PIN + 인테리어 2단계 실측 + 100점 평가 등급제) ---
    getAuctions: function (category) {
      var local = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      if (useRemoteDB()) {
        var qs = (category && category !== 'ALL')
          ? ('?category=eq.' + encodeURIComponent(category) + '&select=*&order=created_at.desc')
          : '?select=*&order=created_at.desc';
        return sbFetch('/rest/v1/auctions' + qs).then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          if (!category || category === 'ALL') write(KEYS.AUCTIONS, list);
          return list;
        }).catch(function () {
          return (category && category !== 'ALL') ? local.filter(function (a) { return a.category === category; }) : local;
        });
      }
      if (category && category !== 'ALL') {
        local = local.filter(function (a) { return a.category === category; });
      }
      return Promise.resolve(local);
    },
    createAuction: function (data) {
      if (!data.title || !data.category || !data.customer_phone) {
        return Promise.reject(new Error('품목명, 카테고리, 연락처는 필수입니다.'));
      }
      var list = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      var now = new Date();
      var deadlineHours = Number(data.deadline_hours) || 48;
      var deadline = new Date(now.getTime() + deadlineHours * 3600 * 1000).toISOString();
      var normPhone = normalizePhone(data.customer_phone) || String(data.customer_phone).trim();
      var pinHash = data.access_pin ? hashCustomerPin(data.access_pin) : (data.access_pin_hash || null);
      var attr = read(KEYS.ATTRIBUTION, null);
      var agentId = sanitizeAgentId(data.agent_id || (attr && attr.agent_id));
      var groupId = data.include_interior_package ? ('PKG-' + Date.now().toString(36).toUpperCase()) : (data.project_group_id || null);

      // 아파트 평면도 라이브러리 자동 축적
      var floorPlanId = data.floor_plan_id || null;
      if (data.apt_complex_name && data.apt_type_spec && data.floor_plan_image) {
        var plans = read(KEYS.FLOOR_PLANS, []);
        var existingFp = plans.find(function (fp) {
          return fp.complex_name === String(data.apt_complex_name).trim() && fp.type_spec === String(data.apt_type_spec).trim();
        });
        if (existingFp) {
          existingFp.usage_count = (existingFp.usage_count || 1) + 1;
          floorPlanId = existingFp.floor_plan_id;
        } else {
          floorPlanId = 'FP-' + Date.now().toString(36).toUpperCase();
          plans.unshift({
            floor_plan_id: floorPlanId,
            region: String(data.region || '').trim(),
            complex_name: String(data.apt_complex_name).trim(),
            type_spec: String(data.apt_type_spec).trim(),
            area_pyeong: data.area_pyeong ? Number(data.area_pyeong) : null,
            image_data_url: data.floor_plan_image,
            usage_count: 1,
            created_at: now.toISOString()
          });
        }
        write(KEYS.FLOOR_PLANS, plans);
      }

      var item = {
        auction_id: 'AUC-' + Date.now().toString(36).toUpperCase(),
        project_group_id: groupId,
        customer_name: String(data.customer_name || '사장님*').trim(),
        customer_phone: normPhone,
        customer_phone_mask: maskPhoneNumber(normPhone),
        access_pin_hash: pinHash,
        agent_id: agentId,
        title: String(data.title).trim(),
        category: data.category,
        condition_pref: String(data.condition_pref || 'BOTH').toUpperCase(),
        size_spec: String(data.size_spec || '').trim(),
        desired_price: Number(data.desired_price) || 0,
        region: String(data.region || '전국').trim(),
        area_pyeong: data.area_pyeong ? Number(data.area_pyeong) : null,
        biz_type: String(data.biz_type || '').trim(),
        work_scope: String(data.work_scope || '').trim(),
        desired_start_date: String(data.desired_start_date || '').trim(),
        apt_complex_name: String(data.apt_complex_name || '').trim(),
        apt_type_spec: String(data.apt_type_spec || '').trim(),
        floor_plan_id: floorPlanId,
        site_photos: Array.isArray(data.site_photos) ? data.site_photos : [],
        notes: String(data.notes || '').trim(),
        status: 'OPEN',
        selected_bid_id: null,
        bid_count: 0,
        lowest_bid: Number(data.desired_price) || 0,
        commission_rate_pct: 3.0,
        deadline: data.deadline || deadline,
        created_at: now.toISOString()
      };
      list.unshift(item);

      var createdRows = [item];
      // 기기+인테리어 원스톱 패키지 동시 발주
      if (data.include_interior_package && data.category !== 'INTERIOR') {
        var pkgItem = Object.assign({}, clone(item), {
          auction_id: 'AUC-' + (Date.now() + 1).toString(36).toUpperCase() + 'I',
          category: 'INTERIOR',
          title: '[패키지 연계] ' + item.region + ' 주방 인테리어·방수·닥트 동시 시공 견적',
          work_scope: item.work_scope || '바닥 방수·위생 타일·후드/닥트 연계 시공',
          notes: '주방기기(' + item.title + ')와 묶음 패키지 발주 — 동시 시공 할인 견적 환영'
        });
        list.unshift(pkgItem);
        createdRows.push(pkgItem);
      }

      write(KEYS.AUCTIONS, list);
      if (useRemoteDB()) {
        var fpPromise = Promise.resolve();
        if (floorPlanId && data.apt_complex_name && data.apt_type_spec && data.floor_plan_image) {
          fpPromise = sbFetch('/rest/v1/floor_plans?on_conflict=floor_plan_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify({
              floor_plan_id: floorPlanId,
              region: String(data.region || '').trim(),
              complex_name: String(data.apt_complex_name).trim(),
              type_spec: String(data.apt_type_spec).trim(),
              area_pyeong: data.area_pyeong ? Number(data.area_pyeong) : null,
              image_data_url: data.floor_plan_image,
              usage_count: 1,
              created_at: now.toISOString()
            })
          }).catch(function () {});
        }
        return fpPromise.then(function () {
          return sbFetch('/rest/v1/auctions', {
            method: 'POST',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify(createdRows)
          });
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : item; }).catch(function () { return item; });
      }
      return Promise.resolve(item);
    },
    extendAuctionDeadline: function (auctionId, extraHours) {
      var list = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      var auc = list.find(function (a) { return a.auction_id === auctionId; });
      if (!auc) return Promise.reject(new Error('경매를 찾을 수 없습니다.'));
      var hrs = Number(extraHours) || 48;
      var baseMs = Math.max(Date.now(), Date.parse(auc.deadline || '') || Date.now());
      auc.deadline = new Date(baseMs + hrs * 3600 * 1000).toISOString();
      if (auc.status === 'EXPIRED' || auc.status === 'CLOSED') auc.status = 'OPEN';
      write(KEYS.AUCTIONS, list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/auctions?auction_id=eq.' + encodeURIComponent(auctionId), {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({ deadline: auc.deadline, status: auc.status })
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : clone(auc); }).catch(function () { return clone(auc); });
      }
      return Promise.resolve(clone(auc));
    },
    getAuctionBids: function (auctionId) {
      var sortBids = function (bids) {
        var gradeRank = { S: 0, A: 1, B: 2, C: 3 };
        return bids.slice().sort(function (a, b) {
          if (a.bid_price !== b.bid_price) return a.bid_price - b.bid_price;
          return (gradeRank[a.dealer_grade] || 1) - (gradeRank[b.dealer_grade] || 1);
        });
      };
      var local = read(KEYS.AUCTION_BIDS, SEED_AUCTION_BIDS);
      if (useRemoteDB()) {
        var qs = auctionId
          ? ('?auction_id=eq.' + encodeURIComponent(auctionId) + '&select=*')
          : '?select=*&order=created_at.desc';
        return sbFetch('/rest/v1/auction_bids' + qs).then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          if (!auctionId) write(KEYS.AUCTION_BIDS, list);
          return auctionId ? sortBids(list) : list;
        }).catch(function () {
          return auctionId ? sortBids(local.filter(function (b) { return b.auction_id === auctionId; })) : local;
        });
      }
      if (!auctionId) return Promise.resolve(local);
      return Promise.resolve(sortBids(local.filter(function (b) { return b.auction_id === auctionId; })));
    },
    submitBid: function (bid) {
      if (!bid.auction_id || !bid.dealer_name || !bid.bid_price) {
        return Promise.reject(new Error('경매 번호, 입찰 업체명, 입찰 금액은 필수입니다.'));
      }
      var allAuctions = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      var targetAuc = allAuctions.find(function (a) { return a.auction_id === bid.auction_id; });
      if (!targetAuc) return Promise.reject(new Error('존재하지 않는 역경매입니다.'));
      if (targetAuc.status !== 'OPEN' && targetAuc.status !== 'SURVEYING') {
        return Promise.reject(new Error('이미 마감되었거나 낙찰 완료된 경매입니다.'));
      }
      if (targetAuc.deadline && Date.parse(targetAuc.deadline) < Date.now()) {
        return Promise.reject(new Error('입찰 마감 시간이 경과하여 입찰할 수 없습니다.'));
      }

      var dealerGrade = bid.dealer_grade || 'A';
      var assocCertified = !!bid.assoc_certified;
      if (bid.dealer_id) {
        var dealers = read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS);
        var dlr = dealers.find(function (d) { return d.dealer_id === bid.dealer_id; });
        if (dlr) {
          if (dlr.status !== 'APPROVED' && dlr.status !== 'ACTIVE') {
            return Promise.reject(new Error('본사 관리자 승인 완료된 공급사만 입찰할 수 있습니다. (현재 상태: ' + dlr.status + ')'));
          }
          if (dlr.grade === 'C') {
            return Promise.reject(new Error('평가 등급(C등급)으로 인해 입찰 권한이 정지된 업체입니다.'));
          }
          var allowed = Array.isArray(dlr.allowed_categories) ? dlr.allowed_categories : defaultAllowedCategories(dlr.dealer_type);
          if (allowed.indexOf(targetAuc.category) === -1 && allowed.indexOf('ALL') === -1) {
            return Promise.reject(new Error('승인된 전문 분야(' + allowed.join(', ') + ') 외 경매에는 입찰할 수 없습니다.'));
          }
          dealerGrade = dlr.grade || 'A';
          assocCertified = !!dlr.assoc_certified;
        }
      }

      var allBids = read(KEYS.AUCTION_BIDS, SEED_AUCTION_BIDS);
      var price = Number(bid.bid_price) || 0;
      if (price <= 0) return Promise.reject(new Error('입찰 금액은 0원보다 커야 합니다.'));

      var newBid = {
        bid_id: 'BID-' + Date.now().toString(36).toUpperCase(),
        auction_id: bid.auction_id,
        dealer_id: bid.dealer_id || ('DL_' + Date.now().toString(36).toUpperCase()),
        dealer_name: String(bid.dealer_name).trim(),
        dealer_grade: dealerGrade,
        assoc_certified: assocCertified,
        bid_price: price,
        final_price: null,
        warranty_months: Number(bid.warranty_months) || 12,
        delivery_days: Number(bid.delivery_days) || 3,
        work_scope_detail: String(bid.work_scope_detail || '').trim(),
        benefits: String(bid.benefits || '').trim(),
        status: 'BIDDING',
        created_at: new Date().toISOString()
      };
      allBids.unshift(newBid);
      write(KEYS.AUCTION_BIDS, allBids);

      targetAuc.bid_count = (targetAuc.bid_count || 0) + 1;
      if (!targetAuc.lowest_bid || price < targetAuc.lowest_bid) {
        targetAuc.lowest_bid = price;
      }
      write(KEYS.AUCTIONS, allAuctions);

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/auction_bids', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(newBid)
        }).then(function () {
          return sbFetch('/rest/v1/auctions?auction_id=eq.' + encodeURIComponent(bid.auction_id), {
            method: 'PATCH',
            body: JSON.stringify({ bid_count: targetAuc.bid_count, lowest_bid: targetAuc.lowest_bid })
          }).catch(function () {});
        }).then(function () { return newBid; }).catch(function () { return newBid; });
      }
      return Promise.resolve(newBid);
    },
    selectForSurvey: function (auctionId, bidId, customerPin) {
      var allBids = read(KEYS.AUCTION_BIDS, SEED_AUCTION_BIDS);
      var allAuctions = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      var bid = allBids.find(function (b) { return b.bid_id === bidId && b.auction_id === auctionId; });
      var auc = allAuctions.find(function (a) { return a.auction_id === auctionId; });
      if (!bid || !auc) return Promise.reject(new Error('경매 또는 입찰 정보를 찾을 수 없습니다.'));
      if (auc.access_pin_hash && hashCustomerPin(customerPin) !== auc.access_pin_hash) {
        return Promise.reject(new Error('고객 간편 비밀번호 6자리가 일치하지 않습니다.'));
      }
      bid.status = 'SURVEY_SELECTED';
      auc.status = 'SURVEYING';
      write(KEYS.AUCTION_BIDS, allBids);
      write(KEYS.AUCTIONS, allAuctions);
      if (useRemoteDB()) {
        return Promise.all([
          sbFetch('/rest/v1/auction_bids?bid_id=eq.' + encodeURIComponent(bidId), { method: 'PATCH', body: JSON.stringify({ status: 'SURVEY_SELECTED' }) }).catch(function () {}),
          sbFetch('/rest/v1/auctions?auction_id=eq.' + encodeURIComponent(auctionId), { method: 'PATCH', body: JSON.stringify({ status: 'SURVEYING' }) }).catch(function () {})
        ]).then(function () { return { ok: true, auction: clone(auc), bid: clone(bid) }; });
      }
      return Promise.resolve({ ok: true, auction: clone(auc), bid: clone(bid) });
    },
    acceptBid: function (auctionId, bidId, customerPin, opts) {
      var options = opts || {};
      var allBids = read(KEYS.AUCTION_BIDS, SEED_AUCTION_BIDS);
      var allAuctions = read(KEYS.AUCTIONS, SEED_AUCTIONS);
      var bid = allBids.find(function (b) { return b.bid_id === bidId; });
      var auc = allAuctions.find(function (a) { return a.auction_id === auctionId; });
      if (!bid || !auc) return Promise.reject(new Error('경매 또는 입찰 정보를 찾을 수 없습니다.'));
      if (!options.adminOverride && auc.access_pin_hash && hashCustomerPin(customerPin) !== auc.access_pin_hash) {
        return Promise.reject(new Error('낙찰 확정을 위해 등록 시 설정한 6자리 간편 비밀번호가 필요합니다.'));
      }

      allBids.forEach(function (b) {
        if (b.auction_id === auctionId) {
          b.status = (b.bid_id === bidId) ? 'ACCEPTED' : 'REJECTED';
        }
      });
      auc.status = 'ACCEPTED';
      auc.selected_bid_id = bidId;

      write(KEYS.AUCTION_BIDS, allBids);
      write(KEYS.AUCTIONS, allAuctions);

      var rate = Number(auc.commission_rate_pct) || 3.0;
      var finalAmt = Number(bid.final_price || bid.bid_price) || 0;
      var commissionAmount = Math.round(finalAmt * (rate / 100));

      // QR 영업자 귀속 실적 자동 연동
      if (auc.agent_id) {
        try {
          api.recordAffiliateSale({
            agent_id: auc.agent_id,
            customer_phone: auc.customer_phone,
            product_id: auc.auction_id,
            product_name: '[역경매 낙찰] ' + auc.title,
            sale_amount: finalAmt,
            commission_rate: rate
          });
        } catch (e) {}
      }

      var resultObj = {
        ok: true,
        auction: clone(auc),
        bid: clone(bid),
        revealed_customer_phone: auc.customer_phone,
        commission_amount: commissionAmount
      };
      if (useRemoteDB()) {
        if (auc.customer_phone && api.sendNotification) {
          api.sendNotification({
            to: auc.customer_phone,
            subject: '[Dr.119 역경매 낙찰 확정]',
            event_type: 'AUCTION_ACCEPTED',
            text: '[Dr.119 역경매 낙찰 확정]\n건명: ' + auc.title + '\n낙찰 업체: ' + bid.dealer_name + '\n확정가: ' + finalAmt.toLocaleString('ko-KR') + '원\n대표상담: 1661-0783'
          }).catch(function () {});
        }
        return Promise.all([
          sbFetch('/rest/v1/auction_bids?auction_id=eq.' + encodeURIComponent(auctionId) + '&bid_id=neq.' + encodeURIComponent(bidId), { method: 'PATCH', body: JSON.stringify({ status: 'REJECTED' }) }).catch(function () {}),
          sbFetch('/rest/v1/auction_bids?bid_id=eq.' + encodeURIComponent(bidId), { method: 'PATCH', body: JSON.stringify({ status: 'ACCEPTED' }) }).catch(function () {}),
          sbFetch('/rest/v1/auctions?auction_id=eq.' + encodeURIComponent(auctionId), { method: 'PATCH', body: JSON.stringify({ status: 'ACCEPTED', selected_bid_id: bidId }) }).catch(function () {})
        ]).then(function () { return resultObj; });
      }
      return Promise.resolve(resultObj);
    },
    getAuctionDealers: function () {
      var norm = function (arr) {
        return (arr || []).map(function (d) {
          if (!d.allowed_categories) d.allowed_categories = defaultAllowedCategories(d.dealer_type);
          if (!d.grade) d.grade = 'A';
          if (d.eval_total_score === undefined) d.eval_total_score = 90;
          if (!d.education_status) d.education_status = d.status === 'ACTIVE' || d.status === 'APPROVED' ? 'COMPLETED' : 'PENDING';
          return d;
        });
      };
      var local = norm(read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS));
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/auction_dealers?select=*&order=created_at.desc').then(function (rows) {
          var list = norm(Array.isArray(rows) ? rows : []);
          write(KEYS.AUCTION_DEALERS, list);
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },
    registerAuctionDealer: function (dealer) {
      if (!dealer.company_name || !dealer.biz_no || !dealer.phone) {
        return Promise.reject(new Error('업체명, 사업자번호, 연락처는 필수입니다.'));
      }
      var list = read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS);
      var dType = dealer.dealer_type || 'DISTRIBUTOR';
      var item = {
        dealer_id: 'DL_' + Date.now().toString(36).toUpperCase(),
        company_name: String(dealer.company_name).trim(),
        dealer_type: dType,
        allowed_categories: Array.isArray(dealer.allowed_categories) && dealer.allowed_categories.length
          ? dealer.allowed_categories : defaultAllowedCategories(dType),
        biz_no: String(dealer.biz_no).trim(),
        rep_name: String(dealer.rep_name || '대표').trim(),
        phone: normalizePhone(dealer.phone) || dealer.phone,
        pin_hash: dealer.pin ? hashCustomerPin(dealer.pin) : null,
        region: String(dealer.region || '전국').trim(),
        status: 'PENDING', // 관리자 승인 대기
        assoc_certified: false,
        education_status: 'PENDING',
        eval_quality_score: 26,
        eval_schedule_score: 21,
        eval_pricing_score: 17,
        eval_service_score: 21,
        eval_total_score: 85,
        grade: 'A',
        penalty_strikes: 0,
        rating: 5.0,
        review_count: 0,
        created_at: new Date().toISOString()
      };
      list.unshift(item);
      write(KEYS.AUCTION_DEALERS, list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/auction_dealers', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(item)
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : item; }).catch(function () { return item; });
      }
      return Promise.resolve(item);
    },
    updateDealerApproval: function (dealerId, patch) {
      var list = read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS);
      var d = list.find(function (x) { return x.dealer_id === dealerId; });
      if (!d) return Promise.reject(new Error('공급사를 찾을 수 없습니다.'));
      var remotePatch = {};
      if (patch.status) { d.status = patch.status; remotePatch.status = patch.status; }
      if (patch.status === 'APPROVED') {
        d.approved_at = new Date().toISOString();
        d.approved_by = 'HQ_ADMIN';
        remotePatch.approved_at = d.approved_at;
        remotePatch.approved_by = d.approved_by;
      }
      if (typeof patch.assoc_certified === 'boolean') { d.assoc_certified = patch.assoc_certified; remotePatch.assoc_certified = patch.assoc_certified; }
      if (patch.education_status) {
        d.education_status = patch.education_status;
        remotePatch.education_status = patch.education_status;
        if (patch.education_status === 'COMPLETED') {
          d.education_completed_at = new Date().toISOString();
          remotePatch.education_completed_at = d.education_completed_at;
        }
      }
      if (Array.isArray(patch.allowed_categories) && patch.allowed_categories.length) {
        d.allowed_categories = patch.allowed_categories;
        remotePatch.allowed_categories = patch.allowed_categories;
      }
      write(KEYS.AUCTION_DEALERS, list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/auction_dealers?dealer_id=eq.' + encodeURIComponent(dealerId), {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(remotePatch)
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : clone(d); }).catch(function () { return clone(d); });
      }
      return Promise.resolve(clone(d));
    },
    verifyDealerCredentials: function (bizNoOrPhone, pin) {
      var cleanKey = String(bizNoOrPhone || '').replace(/[^0-9]/g, '');
      var pinHash = hashCustomerPin(pin);
      if (!cleanKey || !pinHash) return Promise.resolve(null);
      var list = read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS);
      var found = list.find(function (d) {
        var b = String(d.biz_no || '').replace(/[^0-9]/g, '');
        var p = String(d.phone || '').replace(/[^0-9]/g, '');
        return (b === cleanKey || p === cleanKey) && d.pin_hash === pinHash;
      });
      return Promise.resolve(found ? clone(found) : null);
    },
    evaluatePartner: function (ev) {
      if (!ev || !ev.dealer_id) return Promise.reject(new Error('평가 대상 공급사 ID가 필요합니다.'));
      var q = Math.max(0, Math.min(30, Number(ev.quality_score) || 0));
      var sc = Math.max(0, Math.min(25, Number(ev.schedule_score) || 0));
      var pr = Math.max(0, Math.min(20, Number(ev.pricing_score) || 0));
      var sv = Math.max(0, Math.min(25, Number(ev.service_score) || 0));
      var total = q + sc + pr + sv;

      var dealers = read(KEYS.AUCTION_DEALERS, SEED_AUCTION_DEALERS);
      var d = dealers.find(function (x) { return x.dealer_id === ev.dealer_id; });
      if (!d) return Promise.reject(new Error('공급사를 찾을 수 없습니다.'));

      var evals = read(KEYS.PARTNER_EVALUATIONS, []);
      var rec = {
        eval_id: 'EV-' + Date.now().toString(36).toUpperCase(),
        dealer_id: ev.dealer_id,
        auction_id: ev.auction_id || null,
        evaluator_type: ev.evaluator_type || 'HQ_ADMIN',
        quality_score: q,
        schedule_score: sc,
        pricing_score: pr,
        service_score: sv,
        total_score: total,
        dumping_violation: !!ev.dumping_violation,
        memo: String(ev.memo || '').trim(),
        created_at: new Date().toISOString()
      };
      evals.unshift(rec);
      write(KEYS.PARTNER_EVALUATIONS, evals);

      // 누적 평균 점수 및 자동 등급/정지 산정
      var myEvals = evals.filter(function (x) { return x.dealer_id === ev.dealer_id; });
      var avg = function (field) {
        return Math.round((myEvals.reduce(function (s, x) { return s + x[field]; }, 0) / myEvals.length) * 10) / 10;
      };
      d.eval_quality_score = avg('quality_score');
      d.eval_schedule_score = avg('schedule_score');
      d.eval_pricing_score = avg('pricing_score');
      d.eval_service_score = avg('service_score');
      d.eval_total_score = Math.round((d.eval_quality_score + d.eval_schedule_score + d.eval_pricing_score + d.eval_service_score) * 10) / 10;
      d.review_count = myEvals.length;
      d.rating = Math.round((d.eval_total_score / 20) * 10) / 10;
      d.penalty_strikes = myEvals.filter(function (x) { return x.dumping_violation; }).length;

      var g = computePartnerGrade(d.eval_total_score, d.penalty_strikes);
      d.grade = g.grade;
      if (g.autoSuspend) d.status = 'SUSPENDED';

      write(KEYS.AUCTION_DEALERS, dealers);
      if (useRemoteDB()) {
        return Promise.all([
          sbFetch('/rest/v1/partner_evaluations', { method: 'POST', body: JSON.stringify(rec) }).catch(function () {}),
          sbFetch('/rest/v1/auction_dealers?dealer_id=eq.' + encodeURIComponent(ev.dealer_id), {
            method: 'PATCH',
            body: JSON.stringify({
              eval_quality_score: d.eval_quality_score,
              eval_schedule_score: d.eval_schedule_score,
              eval_pricing_score: d.eval_pricing_score,
              eval_service_score: d.eval_service_score,
              eval_total_score: d.eval_total_score,
              review_count: d.review_count,
              rating: d.rating,
              penalty_strikes: d.penalty_strikes,
              grade: d.grade,
              status: d.status
            })
          }).catch(function () {})
        ]).then(function () { return { evaluation: rec, dealer: clone(d), gradeInfo: g }; });
      }
      return Promise.resolve({ evaluation: rec, dealer: clone(d), gradeInfo: g });
    },
    getPartnerEvaluations: function (dealerId) {
      var local = read(KEYS.PARTNER_EVALUATIONS, []);
      if (useRemoteDB()) {
        var qs = dealerId ? ('?dealer_id=eq.' + encodeURIComponent(dealerId) + '&select=*&order=created_at.desc') : '?select=*&order=created_at.desc';
        return sbFetch('/rest/v1/partner_evaluations' + qs).then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          if (!dealerId) write(KEYS.PARTNER_EVALUATIONS, list);
          return list;
        }).catch(function () {
          return dealerId ? local.filter(function (x) { return x.dealer_id === dealerId; }) : local;
        });
      }
      if (dealerId) local = local.filter(function (x) { return x.dealer_id === dealerId; });
      return Promise.resolve(local);
    },
    findFloorPlans: function (complexName, typeSpec) {
      var cn = String(complexName || '').trim().toLowerCase();
      var ts = String(typeSpec || '').trim().toLowerCase();
      var filterFn = function (plans) {
        return (plans || []).filter(function (fp) {
          if (cn && String(fp.complex_name || '').toLowerCase().indexOf(cn) === -1) return false;
          if (ts && String(fp.type_spec || '').toLowerCase().indexOf(ts) === -1) return false;
          return true;
        });
      };
      var local = read(KEYS.FLOOR_PLANS, []);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/floor_plans?select=*&order=usage_count.desc').then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          write(KEYS.FLOOR_PLANS, list);
          return filterFn(list);
        }).catch(function () { return filterFn(local); });
      }
      return Promise.resolve(filterFn(local));
    },

    // --- 전국 24시콜 기준 실시간 화물 운임 계산 엔진 (1톤 표준) ---
    calcFreightRate: function (origin, destination, customKm) {
      var km = Number(customKm) || 0;
      if (!km) {
        var text = (origin + ' ' + destination);
        if (/진주|부산|창원|울산|김해|통영/i.test(text) && /반월|화성|안산|서울|경기|인천/i.test(text)) km = 330;
        else if (/대구|포항|구미|경주/i.test(text) && /서울|경기|인천|화성/i.test(text)) km = 270;
        else if (/광주|목포|순천|여수/i.test(text) && /서울|경기|인천|화성/i.test(text)) km = 290;
        else if (/전주|익산|군산/i.test(text) && /서울|경기|인천|화성/i.test(text)) km = 200;
        else if (/대전|세종|천안|청주/i.test(text) && /서울|경기|인천|화성/i.test(text)) km = 130;
        else if (/강릉|속초|동해/i.test(text) && /서울|경기|인천|화성/i.test(text)) km = 210;
        else km = 45;
      }

      var charter = 0;
      var consolidated = 0;

      if (km <= 30) {
        charter = 50000; consolidated = 40000;
      } else if (km <= 60) {
        charter = 70000; consolidated = 50000;
      } else if (km <= 100) {
        charter = 95000; consolidated = 65000;
      } else if (km <= 150) {
        charter = 130000; consolidated = 85000;
      } else if (km <= 200) {
        charter = 160000; consolidated = 100000;
      } else if (km <= 260) {
        charter = 190000; consolidated = 120000;
      } else {
        charter = 220000;
        consolidated = 140000; // 반월 ↔ 진주 등 300km 이상 표준 실비
      }

      var discountPct = Math.round((1 - consolidated / charter) * 100);
      return Promise.resolve({
        distance_km: km,
        origin: origin || '경기 화성시 반월동 (본사 팩토리)',
        destination: destination || '경남 진주시',
        charter_price: charter,
        consolidated_price: consolidated,
        discount_rate: discountPct + '% 절감',
        recommendation: '혼적(합포장) 이용 시 독차 대비 약 ' + discountPct + '% 절감',
        commission_rate_pct: 3.0,
        call24_standard: true
      });
    },

    listPartnerLeads: function () {
      var local = read('dr119_partner_leads', []).map(hydratePartnerCrm);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/partner_leads?select=*&order=created_at.desc').then(function (rows) {
          var list = (Array.isArray(rows) ? rows : []).map(hydratePartnerCrm);
          write('dr119_partner_leads', list);
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },

    submitPartnerLead: function (lead) {
      if (!lead || !String(lead.name || '').trim()) {
        return Promise.reject(new Error('성함을 입력해 주세요.'));
      }
      var cleanPhone = lead.phone ? (normalizePhone(lead.phone) || String(lead.phone).trim()) : '';
      var suffix = cleanPhone.replace(/[^0-9]/g, '').slice(-4) || String(Math.floor(1000 + Math.random() * 9000));
      var code = lead.agent_code || ('DR' + suffix + Date.now().toString(36).slice(-2).toUpperCase());
      var createdIso = lead.created_at || new Date().toISOString();
      var defaultExp = new Date(new Date(createdIso).getTime() + 365 * 86400000).toISOString();
      var crmPack = {
        member_status: lead.member_status || 'ACTIVE',
        member_grade: lead.member_grade || 'PARTNER',
        bank_name: String(lead.bank_name || '').trim(),
        bank_account: String(lead.bank_account || '').trim(),
        bank_holder: String(lead.bank_holder || '').trim(),
        expires_at: lead.expires_at || defaultExp,
        admin_memo: String(lead.admin_memo || '').trim(),
        shop_title: String(lead.shop_title || '').trim(),
        shop_intro: String(lead.shop_intro || '').trim(),
        shop_phone: String(lead.shop_phone || '').trim(),
        shop_kakao: String(lead.shop_kakao || '').trim()
      };
      var baseMemo = stripCrmTag(lead.memo || '');
      var rec = {
        id: lead.id || ('LEAD-' + Date.now().toString(36).toUpperCase()),
        agent_code: String(code).toUpperCase(),
        kakao_id: lead.kakao_id ? String(lead.kakao_id) : null,
        sponsor_code: lead.sponsor_code ? String(lead.sponsor_code).toUpperCase() : null,
        role: String(lead.role || 'SALES_PARTNER'),
        role_label: String(lead.role_label || lead.role || '평생 수익 영업 파트너'),
        name: String(lead.name || '').trim(),
        phone: cleanPhone,
        region: String(lead.region || '전국').trim(),
        memo: packCrmTag(baseMemo, crmPack),
        training_status: String(lead.training_status || '가입 완료 · QR 활성'),
        card_requested: Boolean(lead.card_requested),
        card_request_type: String(lead.card_request_type || ''),
        card_request_label: String(lead.card_request_label || ''),
        card_request_status: String(lead.card_request_status || ''),
        card_requested_at: lead.card_requested_at || null,
        created_at: createdIso
      };
      var hydrated = hydratePartnerCrm(rec);
      var leads = read('dr119_partner_leads', []);
      var idx = leads.findIndex(function (x) { return x.id === rec.id || x.agent_code === rec.agent_code; });
      if (idx >= 0) leads[idx] = hydrated; else leads.unshift(hydrated);
      write('dr119_partner_leads', leads);

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/partner_leads?on_conflict=agent_code', {
          method: 'POST',
          headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
          body: JSON.stringify(rec)
        }).then(function (rows) {
          var saved = (rows && rows[0]) ? hydratePartnerCrm(rows[0]) : hydrated;
          return saved;
        }).catch(function () { return hydrated; });
      }
      return Promise.resolve(hydrated);
    },

    updatePartnerLead: function (id, patch) {
      if (!id) return Promise.reject(new Error('파트너 ID가 필요합니다.'));
      var leads = read('dr119_partner_leads', []);
      var existing = leads.find(function (l) { return l.id === id || l.agent_code === id; }) || {};
      var merged = hydratePartnerCrm(Object.assign({}, existing, patch));
      var crmPack = {
        member_status: merged.member_status || 'ACTIVE',
        member_grade: merged.member_grade || 'PARTNER',
        bank_name: String(merged.bank_name || '').trim(),
        bank_account: String(merged.bank_account || '').trim(),
        bank_holder: String(merged.bank_holder || '').trim(),
        expires_at: merged.expires_at || null,
        admin_memo: String(merged.admin_memo || '').trim(),
        shop_title: String(merged.shop_title || '').trim(),
        shop_intro: String(merged.shop_intro || '').trim(),
        shop_phone: String(merged.shop_phone || '').trim(),
        shop_kakao: String(merged.shop_kakao || '').trim(),
        recruit_bonus_paid: Boolean(merged.recruit_bonus_paid),
        recruit_bonus_paid_at: merged.recruit_bonus_paid_at || ''
      };
      // 안전한 실서버 코어 컬럼만 PATCH + CRM/미니홈피 메타는 memo에 무손실 동기화
      var safePatch = {};
      var coreCols = ['sponsor_code', 'role', 'role_label', 'name', 'phone', 'region', 'training_status', 'card_requested', 'card_request_type', 'card_request_label', 'card_request_status', 'card_requested_at'];
      coreCols.forEach(function (k) {
        if (Object.prototype.hasOwnProperty.call(patch, k)) safePatch[k] = patch[k];
      });
      if (Object.prototype.hasOwnProperty.call(patch, 'memo') || Object.prototype.hasOwnProperty.call(patch, 'member_status') ||
          Object.prototype.hasOwnProperty.call(patch, 'member_grade') || Object.prototype.hasOwnProperty.call(patch, 'bank_name') ||
          Object.prototype.hasOwnProperty.call(patch, 'bank_account') || Object.prototype.hasOwnProperty.call(patch, 'bank_holder') ||
          Object.prototype.hasOwnProperty.call(patch, 'expires_at') || Object.prototype.hasOwnProperty.call(patch, 'admin_memo') ||
          Object.prototype.hasOwnProperty.call(patch, 'shop_title') || Object.prototype.hasOwnProperty.call(patch, 'shop_intro') ||
          Object.prototype.hasOwnProperty.call(patch, 'shop_phone') || Object.prototype.hasOwnProperty.call(patch, 'shop_kakao') ||
          Object.prototype.hasOwnProperty.call(patch, 'recruit_bonus_paid') || Object.prototype.hasOwnProperty.call(patch, 'recruit_bonus_paid_at')) {
        safePatch.memo = packCrmTag(stripCrmTag(Object.prototype.hasOwnProperty.call(patch, 'memo') ? patch.memo : (existing.memo || '')), crmPack);
      }
      var updatedLocal = hydratePartnerCrm(Object.assign({}, existing, safePatch, crmPack));
      leads = leads.map(function (l) {
        return (l.id === id || l.agent_code === id) ? updatedLocal : l;
      });
      write('dr119_partner_leads', leads);

      if (useRemoteDB()) {
        var filterKey = (existing && existing.id) ? ('id=eq.' + encodeURIComponent(existing.id))
          : (/^LEAD-/i.test(String(id)) ? ('id=eq.' + encodeURIComponent(id)) : ('agent_code=eq.' + encodeURIComponent(String(id).toUpperCase())));
        return sbFetch('/rest/v1/partner_leads?' + filterKey, {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(safePatch)
        }).then(function (rows) {
          return (rows && rows[0]) ? hydratePartnerCrm(rows[0]) : updatedLocal;
        }).catch(function () { return updatedLocal; });
      }
      return Promise.resolve(updatedLocal);
    },

    getPartnerByCode: function (agentCode) {
      var clean = sanitizeAgentId(agentCode);
      if (!clean) return Promise.resolve(null);
      var local = read('dr119_partner_leads', []).map(hydratePartnerCrm).find(function (l) {
        return String(l.agent_code || '').toUpperCase() === clean;
      }) || null;
      if (useRemoteDB()) {
        // RLS 잠금 이후에도 공개 미니홈피가 안전하게 동작하도록 공개 전용 RPC 우선 조회
        if (!getSbAuthSession()) {
          return sbFetch('/rest/v1/rpc/get_public_partner_profile', {
            method: 'POST',
            body: { p_code: clean }
          }).then(function (rows) {
            var row = Array.isArray(rows) ? rows[0] : rows;
            if (row && row.agent_code) return hydratePartnerCrm(row);
            return local;
          }).catch(function () {
            return sbFetch('/rest/v1/partner_leads?agent_code=eq.' + encodeURIComponent(clean) + '&select=*&limit=1').then(function (rows) {
              if (Array.isArray(rows) && rows[0]) return hydratePartnerCrm(rows[0]);
              return local;
            }).catch(function () { return local; });
          });
        }
        return sbFetch('/rest/v1/partner_leads?agent_code=eq.' + encodeURIComponent(clean) + '&select=*&limit=1').then(function (rows) {
          if (Array.isArray(rows) && rows[0]) return hydratePartnerCrm(rows[0]);
          return local;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },

    getPartnerCatalog: function (agentCode) {
      var clean = sanitizeAgentId(agentCode);
      if (!clean) return Promise.resolve([]);
      var prefix = 'PP-' + clean + '-';
      return api.getProducts().then(function (all) {
        return (all || []).filter(function (p) {
          if (!p) return false;
          var cat = String(p.category || '');
          if (cat !== 'PARTNER_PRODUCT' && cat !== 'REPAIR_PART') return false;
          return String(p.id || '').toUpperCase().indexOf(prefix) === 0 ||
                 String(p.vendor_name || '').toUpperCase().indexOf(clean) >= 0;
        });
      });
    },

    savePartnerItem: function (agentCode, partnerName, item) {
      var clean = sanitizeAgentId(agentCode);
      if (!clean) return Promise.reject(new Error('파트너 코드가 필요합니다.'));
      if (!item || !String(item.name || '').trim()) return Promise.reject(new Error('상품/부품명을 입력해 주세요.'));
      var priceNum = Number(String(item.price || 0).replace(/[^0-9]/g, ''));
      if (!priceNum || priceNum <= 0) return Promise.reject(new Error('판매 가격(숫자)을 입력해 주세요.'));
      var cat = (item.category === 'REPAIR_PART') ? 'REPAIR_PART' : 'PARTNER_PRODUCT';
      var itemId = item.id || ('PP-' + clean + '-' + Date.now().toString(36).toUpperCase());
      return api.saveProduct({
        id: itemId,
        vendor_name: clean + ' · ' + String(partnerName || '파트너').trim(),
        name: String(item.name).trim(),
        category: cat,
        price: priceNum,
        supply_price: Number(item.supply_price) || 0,
        partner_share_pct: Number(item.partner_share_pct) || 0,
        specs: String(item.specs || '').trim(),
        description: String(item.description || '').trim(),
        image_url: String(item.image_url || '').trim() || 'icons/dr119-mascot-icon.png',
        status: item.status || 'ACTIVE',
        created_at: item.created_at || new Date().toISOString()
      });
    },

    listPartnerCommunity: function () {
      var local = read('dr119_partner_community', []);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/partner_community?select=*&order=created_at.desc').then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          write('dr119_partner_community', list);
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },

    createPartnerPost: function (post) {
      if (!post || !String(post.title || '').trim() || !String(post.body || '').trim()) {
        return Promise.reject(new Error('제목과 내용을 입력해 주세요.'));
      }
      var rec = {
        id: post.id || ('POST-' + Date.now().toString(36).toUpperCase()),
        type: String(post.type || 'ITEM_SUGGEST'),
        author: String(post.author || '익명 파트너').trim(),
        agent_code: post.agent_code ? String(post.agent_code).toUpperCase() : null,
        title: String(post.title).trim(),
        body: String(post.body).trim(),
        admin_reply: '',
        replied_at: null,
        status: 'OPEN',
        created_at: post.created_at || new Date().toISOString()
      };
      var list = read('dr119_partner_community', []);
      list.unshift(rec);
      write('dr119_partner_community', list);

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/partner_community', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(rec)
        }).then(function (rows) {
          return (rows && rows[0]) ? rows[0] : rec;
        }).catch(function () { return rec; });
      }
      return Promise.resolve(rec);
    },

    replyPartnerPost: function (id, reply, status) {
      if (!id) return Promise.reject(new Error('게시글 ID가 필요합니다.'));
      var patch = {
        admin_reply: String(reply || '').trim(),
        replied_at: new Date().toISOString(),
        status: status || 'ANSWERED'
      };
      var list = read('dr119_partner_community', []);
      var updated = null;
      list = list.map(function (p) {
        if (p.id === id) {
          updated = Object.assign({}, p, patch);
          return updated;
        }
        return p;
      });
      write('dr119_partner_community', list);

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/partner_community?id=eq.' + encodeURIComponent(id), {
          method: 'PATCH',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(patch)
        }).then(function (rows) {
          return (rows && rows[0]) ? rows[0] : updated;
        }).catch(function () { return updated; });
      }
      return Promise.resolve(updated);
    },

    listTopsonicInquiries: function () {
      var local = read('dr119_topsonic_inquiries', []);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/topsonic_inquiries?select=*&order=created_at.desc').then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          write('dr119_topsonic_inquiries', list);
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },

    submitTopsonicInquiry: function (inq) {
      if (!inq || !String(inq.region || '').trim() || !String(inq.phone || '').trim()) {
        return Promise.reject(new Error('지역과 연락처를 입력해 주세요.'));
      }
      var attr = read(KEYS.ATTRIBUTION, null);
      var rec = {
        id: 'TS-' + Date.now().toString(36).toUpperCase(),
        dealer_id: String(inq.dealer_id || 'topsonic'),
        agent_id: sanitizeAgentId(inq.agent_id || (attr && attr.agent_id)),
        product: String(inq.product || '').trim(),
        region: String(inq.region || '').trim(),
        phone: normalizePhone(inq.phone) || String(inq.phone).trim(),
        status: 'RECEIVED',
        created_at: new Date().toISOString()
      };
      var list = read('dr119_topsonic_inquiries', []);
      list.unshift(rec);
      write('dr119_topsonic_inquiries', list);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/topsonic_inquiries', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(rec)
        }).then(function (rows) { return (rows && rows[0]) ? rows[0] : rec; }).catch(function () { return rec; });
      }
      return Promise.resolve(rec);
    },

    // --- 방문자 유입 카운터 및 분석 (page_views) ---
    listPageViews: function (limit) {
      var lim = Number(limit) || 1000;
      var local = read('dr119_page_views', []);
      if (useRemoteDB()) {
        return sbFetch('/rest/v1/page_views?select=*&order=created_at.desc&limit=' + lim).then(function (rows) {
          var list = Array.isArray(rows) ? rows : [];
          write('dr119_page_views', list.slice(0, 300));
          return list;
        }).catch(function () { return local; });
      }
      return Promise.resolve(local);
    },

    recordPageView: function (meta) {
      if (typeof window === 'undefined' || !root.location) return Promise.resolve(null);
      var path = (meta && meta.page_path) || (root.location.pathname || '/').split('/').pop() || 'index.html';
      if (/^admin\.html$/i.test(path)) return Promise.resolve(null);

      // 관리자로 로그인한 기기·브라우저는 순수 고객 집계를 위해 자동 제외
      try {
        if (localStorage.getItem('dr119_exclude_admin') === '1') return Promise.resolve(null);
      } catch (e) {}

      // 동일 페이지 10초 이내 중복 새로고침 방지
      try {
        var dedupKey = 'dr119_pv_last_' + path;
        var lastAt = Number(sessionStorage.getItem(dedupKey) || '0');
        if (Date.now() - lastAt < 10000) return Promise.resolve(null);
        sessionStorage.setItem(dedupKey, String(Date.now()));
      } catch (e) {}

      var vid = '';
      try {
        vid = localStorage.getItem('dr119_vid') || '';
        if (!vid) {
          vid = 'V' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 7).toUpperCase();
          localStorage.setItem('dr119_vid', vid);
        }
      } catch (e) { vid = 'V' + Date.now().toString(36); }

      var sid = '';
      try {
        sid = sessionStorage.getItem('dr119_sid') || '';
        if (!sid) {
          sid = 'S' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();
          sessionStorage.setItem('dr119_sid', sid);
        }
      } catch (e) { sid = 'S' + Date.now().toString(36); }

      var qs = new URLSearchParams(root.location.search || '');
      var attr = read(KEYS.ATTRIBUTION, null);
      var agentId = sanitizeAgentId(qs.get('agent_id') || qs.get('ref') || qs.get('sponsor') || (attr && attr.agent_id));
      var utmSource = (qs.get('utm_source') || '').trim().slice(0, 32);
      var utmCampaign = (qs.get('utm_campaign') || '').trim().slice(0, 40);
      var kw = (qs.get('utm_term') || qs.get('query') || qs.get('q') || qs.get('n_query') || '').trim().slice(0, 48);

      var refRaw = (meta && meta.referrer !== undefined) ? meta.referrer : (typeof document !== 'undefined' ? (document.referrer || '') : '');
      if (!kw && refRaw) {
        try {
          var ru = new URL(refRaw);
          kw = (ru.searchParams.get('query') || ru.searchParams.get('q') || ru.searchParams.get('n_query') || ru.searchParams.get('search_query') || '').trim().slice(0, 48);
        } catch (e) {}
      }

      var refLabel = '직접 접속';
      if (utmSource) {
        if (/youtube|yt/i.test(utmSource)) refLabel = '유튜브';
        else if (/naver/i.test(utmSource)) refLabel = '네이버';
        else if (/google/i.test(utmSource)) refLabel = '구글';
        else if (/kakao/i.test(utmSource)) refLabel = '카카오톡/카카오';
        else if (/email|mail|proposal/i.test(utmSource)) refLabel = '이메일·제안서';
        else refLabel = utmSource;
      } else if (refRaw) {
        if (/kakao/i.test(refRaw)) refLabel = '카카오톡/카카오';
        else if (/naver/i.test(refRaw)) refLabel = '네이버';
        else if (/google/i.test(refRaw)) refLabel = '구글';
        else if (/youtube|youtu\.be/i.test(refRaw)) refLabel = '유튜브';
        else if (/daum\.net/i.test(refRaw)) refLabel = '다음';
        else if (/dr119\.org|10x-master\.github\.io/i.test(refRaw)) refLabel = '내부 이동';
        else {
          try { refLabel = new URL(refRaw).hostname; } catch (e) { refLabel = refRaw.slice(0, 40); }
        }
      }
      var refMeta = [refLabel];
      if (utmCampaign) refMeta.push('utm=' + utmCampaign.replace(/[|=]/g, ''));
      if (kw) refMeta.push('kw=' + kw.replace(/[|=]/g, ''));
      if (sid) refMeta.push('sid=' + sid);
      var refPacked = refMeta.join('|');

      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      var deviceType = /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? 'MOBILE' : 'DESKTOP';

      var rec = {
        id: 'PV-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(),
        visitor_id: vid,
        page_path: path,
        agent_id: agentId,
        referrer: refPacked,
        device_type: deviceType,
        created_at: new Date().toISOString()
      };
      var local = read('dr119_page_views', []);
      local.unshift(rec);
      write('dr119_page_views', local.slice(0, 300));

      // 체류 시간(초) & 최대 스크롤 깊이(%) 추적 후 페이지 이탈 시 실서버 기록
      try {
        var enterAt = Date.now();
        var maxScroll = 0;
        var sentDwell = false;
        var calcScroll = function () {
          var docEl = document.documentElement || document.body;
          var sh = Math.max(docEl.scrollHeight || 1, 1);
          var pct = Math.min(100, Math.round(((window.scrollY + window.innerHeight) / sh) * 100));
          if (pct > maxScroll) maxScroll = pct;
        };
        window.addEventListener('scroll', calcScroll, { passive: true });
        calcScroll();
        var flushDwell = function () {
          if (sentDwell) return;
          sentDwell = true;
          var sec = Math.max(1, Math.min(3600, Math.round((Date.now() - enterAt) / 1000)));
          var dwellRec = {
            id: 'DW-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(),
            visitor_id: vid,
            page_path: '__dwell:' + path,
            agent_id: agentId,
            referrer: refPacked + '|dwell=' + sec + '|scroll=' + maxScroll,
            device_type: deviceType,
            created_at: new Date().toISOString()
          };
          if (useRemoteDB()) {
            try {
              fetch(SUPABASE_URL + '/rest/v1/page_views', {
                method: 'POST',
                keepalive: true,
                headers: {
                  apikey: SUPABASE_ANON_KEY,
                  Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
                  'Content-Type': 'application/json',
                  Prefer: 'return=minimal'
                },
                body: JSON.stringify(dwellRec)
              }).catch(function () {});
            } catch (e) {}
          }
        };
        window.addEventListener('pagehide', flushDwell);
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'hidden') flushDwell();
        });
      } catch (e) {}

      if (useRemoteDB()) {
        return sbFetch('/rest/v1/page_views', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(rec)
        }).then(function () { return rec; }).catch(function () { return rec; });
      }
      return Promise.resolve(rec);
    },

    // --- Solapi 자동 문자/알림톡 발송 (Supabase Edge Function 경유, 시크릿 키 서버 보관) ---
    sendNotification: function (payload) {
      if (!useRemoteDB()) return Promise.resolve({ ok: false, skipped: 'local_mock' });
      if (!payload || !payload.to || !payload.text) return Promise.resolve({ ok: false, skipped: 'missing_fields' });
      var cleanTo = normalizePhone(payload.to).replace(/[^0-9]/g, '');
      if (cleanTo.length < 10) return Promise.resolve({ ok: false, skipped: 'invalid_phone' });
      return fetch(SUPABASE_URL + '/functions/v1/send-sms', {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          to: cleanTo,
          text: String(payload.text),
          subject: payload.subject || '[Dr.119 안내]',
          event_type: payload.event_type || 'GENERAL'
        })
      }).then(function (res) {
        return res.json().catch(function () { return { ok: res.ok }; });
      }).catch(function (err) {
        return { ok: false, error: err && err.message ? err.message : 'network_error' };
      });
    }
  };

  // 공개 페이지 자동 방문 카운팅 (admin.html 및 Node/테스트 환경 자동 제외)
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && root.location && !/admin\.html/i.test(root.location.pathname || '')) {
    try {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { api.recordPageView(); });
      } else {
        api.recordPageView();
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------
   * 본사 Super Admin 인증 (SHA-256 해시 검증, 평문 비노출)
   * ------------------------------------------------------------ */
  var ADMIN_SESSION_KEY = 'dr119_hq_auth_v1';
  var ADMIN_AUTH_SALT = 'dr119-hq:';
  var ADMIN_AUTH_HASH = '9bed1ddb7c60b865c0006c0ba0bb7422e426caf788fe034e8025fde68e254d6c';

  var SHA256_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256Hex(str) {
    var bytes = new TextEncoder().encode(String(str == null ? '' : str));
    var bitLen = bytes.length * 8;
    var padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    var buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    var dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 4, bitLen >>> 0, false);
    dv.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000) >>> 0, false);

    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var w = new Int32Array(64);

    for (var i = 0; i < padLen; i += 64) {
      for (var t = 0; t < 16; t++) w[t] = dv.getInt32(i + t * 4, false);
      for (t = 16; t < 64; t++) {
        var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (t = 0; t < 64; t++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) | 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + temp1) | 0;
        d = c; c = b; b = a; a = (temp1 + temp2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(function (v) {
      return ('00000000' + (v >>> 0).toString(16)).slice(-8);
    }).join('');
  }

  function verifyAdminPassword(password) {
    return typeof password === 'string' && password.length > 0 && sha256Hex(ADMIN_AUTH_SALT + password) === ADMIN_AUTH_HASH;
  }

  /* ================================================================
   * 영업회원 CRM 메타데이터 · 네트워크 마케팅 계보 · 1대 정산 엔진
   * - 기본 설계: 네트워크 마케팅 다단계 계보(lineage_path / upline_depth) 무손실 축적
   * - 초기 운영 정책: MAX_PAYOUT_DEPTH = 1 (본인 직추천 + 1대 하위 매출만 정산)
   * ================================================================ */
  var NETWORK_POLICY = {
    MAX_PAYOUT_DEPTH: 1,
    TIER1_BONUS_PCT: 3,
    REPAIR_BONUS_PER_ORDER: 30000,
    EXTEND_DAYS: 365
  };

  function stripCrmTag(memo) {
    return String(memo || '').replace(/\n?__CRM__:\{[\s\S]*\}$/, '').trim();
  }

  function packCrmTag(baseMemo, crmObj) {
    var clean = stripCrmTag(baseMemo);
    try {
      var tag = '__CRM__:' + JSON.stringify(crmObj || {});
      return clean ? (clean + '\n' + tag) : tag;
    } catch (e) {
      return clean;
    }
  }

  function hydratePartnerCrm(raw) {
    if (!raw) return raw;
    var rec = Object.assign({}, raw);
    var parsed = {};
    var m = String(rec.memo || '').match(/__CRM__:(\{[\s\S]*\})$/);
    if (m) {
      try { parsed = JSON.parse(m[1]); } catch (e) { parsed = {}; }
    }
    var createdMs = new Date(rec.created_at || Date.now()).getTime();
    var defaultExp = new Date((Number.isFinite(createdMs) ? createdMs : Date.now()) + NETWORK_POLICY.EXTEND_DAYS * 86400000).toISOString();
    rec.member_status = rec.member_status || parsed.member_status || 'ACTIVE';
    rec.member_grade = rec.member_grade || parsed.member_grade || 'PARTNER';
    rec.bank_name = rec.bank_name || parsed.bank_name || '';
    rec.bank_account = rec.bank_account || parsed.bank_account || '';
    rec.bank_holder = rec.bank_holder || parsed.bank_holder || '';
    rec.expires_at = rec.expires_at || parsed.expires_at || defaultExp;
    rec.admin_memo = rec.admin_memo || parsed.admin_memo || '';
    rec.shop_title = rec.shop_title || parsed.shop_title || '';
    rec.shop_intro = rec.shop_intro || parsed.shop_intro || '';
    rec.shop_phone = rec.shop_phone || parsed.shop_phone || '';
    rec.shop_kakao = rec.shop_kakao || parsed.shop_kakao || '';
    rec.recruit_bonus_paid = Boolean(rec.recruit_bonus_paid || parsed.recruit_bonus_paid);
    rec.recruit_bonus_paid_at = rec.recruit_bonus_paid_at || parsed.recruit_bonus_paid_at || '';
    rec.plain_memo = stripCrmTag(rec.memo || '');
    return rec;
  }

  var RECRUIT_POLICY_KEY = 'dr119_recruit_policy';
  var DEFAULT_RECRUIT_POLICY = {
    program_fee: 100000,
    recruit_bonus: 50000
  };

  function getRecruitPolicy() {
    var saved = read(RECRUIT_POLICY_KEY, DEFAULT_RECRUIT_POLICY);
    return {
      program_fee: Math.max(0, Number(saved && saved.program_fee != null ? saved.program_fee : DEFAULT_RECRUIT_POLICY.program_fee)),
      recruit_bonus: Math.max(0, Number(saved && saved.recruit_bonus != null ? saved.recruit_bonus : DEFAULT_RECRUIT_POLICY.recruit_bonus))
    };
  }

  function saveRecruitPolicy(pol) {
    var clean = {
      program_fee: Math.max(0, Number(pol && pol.program_fee) || 0),
      recruit_bonus: Math.max(0, Number(pol && pol.recruit_bonus) || 0)
    };
    write(RECRUIT_POLICY_KEY, clean);
    return clean;
  }

  function computeRecruitBonuses(leads, orders, policy) {
    var pol = policy || getRecruitPolicy();
    var list = (leads || []).map(hydratePartnerCrm);
    var byCode = {};
    list.forEach(function (p) {
      byCode[String(p.agent_code || '').toUpperCase()] = p;
    });
    var firstOrderByAgent = {};
    (orders || []).forEach(function (o) {
      if (!o || (o.status !== 'COMPLETED' && o.status !== 'SHIPPED')) return;
      var ag = sanitizeAgentId(o.attribution && o.attribution.agent_id);
      if (!ag) return;
      var dt = o.completed_at || o.created_at || '';
      if (!firstOrderByAgent[ag] || (dt && dt < firstOrderByAgent[ag].date)) {
        firstOrderByAgent[ag] = { order_id: o.order_id, date: dt };
      }
    });

    var rows = [];
    list.forEach(function (p) {
      var code = String(p.agent_code || '').toUpperCase();
      var sp = String(p.sponsor_code || '').toUpperCase();
      if (!sp || sp === 'HQ' || sp === code) return;
      var firstOrd = firstOrderByAgent[code] || null;
      var sponsorObj = byCode[sp] || null;
      rows.push({
        lead_id: p.id,
        recruit_code: code,
        recruit_name: p.name || code,
        sponsor_code: sp,
        sponsor_name: sponsorObj ? sponsorObj.name : sp,
        sponsor_bank: sponsorObj && sponsorObj.bank_account ? (sponsorObj.bank_name + ' ' + sponsorObj.bank_account) : '',
        eligible: Boolean(firstOrd),
        first_order_id: firstOrd ? firstOrd.order_id : '',
        first_order_at: firstOrd ? firstOrd.date : '',
        program_fee: firstOrd ? pol.program_fee : 0,
        recruit_bonus: firstOrd ? pol.recruit_bonus : 0,
        paid: Boolean(p.recruit_bonus_paid),
        paid_at: p.recruit_bonus_paid_at || ''
      });
    });
    return rows;
  }

  function buildPartnerNetworkAnalytics(leads, orders, sales, pageViews, opts) {
    var maxDepth = (opts && Number(opts.maxPayoutDepth)) || NETWORK_POLICY.MAX_PAYOUT_DEPTH;
    var tier1Pct = (opts && Number.isFinite(Number(opts.tier1BonusPct))) ? Number(opts.tier1BonusPct) : NETWORK_POLICY.TIER1_BONUS_PCT;
    var repairBonus = (opts && Number.isFinite(Number(opts.repairBonus))) ? Number(opts.repairBonus) : NETWORK_POLICY.REPAIR_BONUS_PER_ORDER;
    var monthFilter = (opts && opts.month) ? String(opts.month) : '';

    var list = (leads || []).map(hydratePartnerCrm);
    var byCode = {};
    var childrenMap = {};
    list.forEach(function (p) {
      var code = String(p.agent_code || p.id || '').toUpperCase();
      p.agent_code = code;
      byCode[code] = p;
      childrenMap[code] = [];
    });
    list.forEach(function (p) {
      var sp = String(p.sponsor_code || '').toUpperCase();
      if (sp && sp !== p.agent_code && childrenMap[sp]) {
        childrenMap[sp].push(p.agent_code);
      }
    });

    function computePath(code) {
      var chain = [code];
      var seen = {};
      seen[code] = true;
      var cur = byCode[code];
      while (cur && cur.sponsor_code) {
        var sp = String(cur.sponsor_code).toUpperCase();
        if (!byCode[sp] || seen[sp]) break;
        seen[sp] = true;
        chain.unshift(sp);
        cur = byCode[sp];
      }
      return 'HQ/' + chain.join('/');
    }

    function collectDownline(code, maxD) {
      var res = [];
      var q = (childrenMap[code] || []).map(function (c) { return { code: c, depth: 1 }; });
      var seen = {};
      seen[code] = true;
      while (q.length) {
        var cur = q.shift();
        if (seen[cur.code]) continue;
        seen[cur.code] = true;
        if (!maxD || cur.depth <= maxD) res.push(cur);
        (childrenMap[cur.code] || []).forEach(function (ch) {
          if (!seen[ch]) q.push({ code: ch, depth: cur.depth + 1 });
        });
      }
      return res;
    }

    // QR 스캔수(page_views), 수리접수(orders), 제휴매출(affiliate_sales) 코드별 집계
    var qrScans = {};
    (pageViews || []).forEach(function (v) {
      var aid = sanitizeAgentId(v.agent_id);
      if (!aid || aid === 'DIRECT') return;
      if (monthFilter && monthKey(v.created_at) !== monthFilter) return;
      qrScans[aid] = (qrScans[aid] || 0) + 1;
    });
    var orderCnt = {};
    var orderCompleted = {};
    (orders || []).forEach(function (o) {
      var aid = sanitizeAgentId(o.agent_id);
      if (!aid || aid === 'DIRECT') return;
      if (monthFilter && monthKey(o.created_at) !== monthFilter) return;
      orderCnt[aid] = (orderCnt[aid] || 0) + 1;
      if (o.status === 'COMPLETED' || o.status === 'CONFIRMED') {
        orderCompleted[aid] = (orderCompleted[aid] || 0) + 1;
      }
    });
    var directSales = {};
    var directComm = {};
    (sales || []).forEach(function (s) {
      var aid = sanitizeAgentId(s.agent_id);
      if (!aid || aid === 'DIRECT') return;
      if (monthFilter && monthKey(s.created_at) !== monthFilter) return;
      directSales[aid] = (directSales[aid] || 0) + (Number(s.amount) || 0);
      directComm[aid] = (directComm[aid] || 0) + (Number(s.commission_amount) || 0);
    });

    var nowMs = Date.now();
    return list.map(function (p) {
      var code = p.agent_code;
      var path = computePath(code);
      var allDown = collectDownline(code, 0);
      var tier1 = allDown.filter(function (d) { return d.depth === 1; });
      var payableDown = allDown.filter(function (d) { return d.depth <= maxDepth; });

      var ownSalesAmt = directSales[code] || 0;
      var ownCommAmt = (directComm[code] || 0) + ((orderCompleted[code] || 0) * repairBonus);
      var downPayableSales = 0;
      payableDown.forEach(function (d) {
        downPayableSales += (directSales[d.code] || 0);
      });
      var sponsorBonus = Math.round(downPayableSales * (tier1Pct / 100));
      var expMs = new Date(p.expires_at).getTime();
      var daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - nowMs) / 86400000) : 365;

      return Object.assign({}, p, {
        lineage_path: path,
        upline_depth: path.split('/').length - 1,
        tier1_count: tier1.length,
        tier1_codes: tier1.map(function (d) { return d.code; }),
        total_downline_count: allDown.length,
        qr_scans: qrScans[code] || 0,
        order_count: orderCnt[code] || 0,
        completed_orders: orderCompleted[code] || 0,
        own_sales: ownSalesAmt,
        own_commission: ownCommAmt,
        tier1_sales: downPayableSales,
        sponsor_bonus: sponsorBonus,
        total_payout: ownCommAmt + sponsorBonus,
        days_left: daysLeft
      });
    });
  }

  function verifyAdminToken(token) {
    return typeof token === 'string' && token === ADMIN_AUTH_HASH;
  }

  return {
    SUPABASE_URL: SUPABASE_URL,
    FIXED_PRICE: FIXED_PRICE,
    SERVICE_TYPES: SERVICE_TYPES,
    ORDER_STATUS: ORDER_STATUS,
    HQ_ID: HQ_ID,
    KEYS: KEYS,
    NETWORK_POLICY: NETWORK_POLICY,
    getRecruitPolicy: getRecruitPolicy,
    saveRecruitPolicy: saveRecruitPolicy,
    computeRecruitBonuses: computeRecruitBonuses,
    hydratePartnerCrm: hydratePartnerCrm,
    buildPartnerNetworkAnalytics: buildPartnerNetworkAnalytics,
    ADMIN_SESSION_KEY: ADMIN_SESSION_KEY,
    ADMIN_AUTH_HASH: ADMIN_AUTH_HASH,
    sha256Hex: sha256Hex,
    hashCustomerPin: hashCustomerPin,
    maskPhoneNumber: maskPhoneNumber,
    defaultAllowedCategories: defaultAllowedCategories,
    computePartnerGrade: computePartnerGrade,
    verifyAdminPassword: verifyAdminPassword,
    verifyAdminToken: verifyAdminToken,
    sanitizeAgentId: sanitizeAgentId,
    parseAgentId: parseAgentId,
    resolveFirstTouch: resolveFirstTouch,
    calcLaborFee: calcLaborFee,
    monthKey: monthKey,
    currentMonthKey: currentMonthKey,
    distributorOfAgent: distributorOfAgent,
    agentsOfDistributor: agentsOfDistributor,
    isBillableOrder: isBillableOrder,
    isContractActive: isContractActive,
    computeCommissionLines: computeCommissionLines,
    computeBilling: computeBilling,
    toCSV: toCSV,
    billingToCSV: billingToCSV,
    formatKRW: formatKRW,
    normalizePhone: normalizePhone,
    generateOrderId: generateOrderId,
    escapeHTML: escapeHTML,
    orderToRow: orderToRow,
    rowToOrder: rowToOrder,
    toStoredOrder: toStoredOrder,
    useRemoteDB: useRemoteDB,
    SEED_PARTNERS: SEED_PARTNERS,
    SEED_MARGINS: SEED_MARGINS,
    SEED_PRODUCTS: SEED_PRODUCTS,
    SEED_AFFILIATE_SALES: SEED_AFFILIATE_SALES,
    SEED_AUCTIONS: SEED_AUCTIONS,
    SEED_AUCTION_BIDS: SEED_AUCTION_BIDS,
    SEED_AUCTION_DEALERS: SEED_AUCTION_DEALERS,
    api: api
  };
});
