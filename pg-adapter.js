/**
 * Dr.119 (dr119.org) — 듀얼 PG 어댑터 (NHN KCP / 토스페이먼츠) & 에스크로·정산 계산기
 * - 가맹점 계약 완료 후 provider('KCP' | 'TOSS')와 상점 키만 설정하면 즉시 실결제 전환 가능
 * - 인테리어: 계약금 30%(협의 조정 가능) + 완공 후 잔금(필요 시 중도금), 완공 후 7일 검수·자동 확정(이의 제기 시 DISPUTE_HOLD)
 * - 초음파 세척기: 설치·시운전 완료 즉시 정산 (7일 보류 없음, 3일 무료체험은 구매 확정 시 정산)
 * - 공급사 선불 예치금 없음
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Dr119PG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PROVIDERS = {
    KCP: { id: 'KCP', name: 'NHN KCP', sdkUrl: 'https://pay.kcp.co.kr/plugin/payplus_web.jsp' },
    TOSS: { id: 'TOSS', name: '토스페이먼츠', sdkUrl: 'https://js.tosspayments.com/v2/standard' }
  };

  var config = {
    provider: 'TOSS',       // 'KCP' | 'TOSS'
    clientKey: '',          // 가맹점 계약 후 주입
    siteCode: '',           // KCP 사이트 코드
    webhookEdgeUrl: ''      // Supabase Edge Function 결제 승인/웹훅 URL
  };

  function configure(next) {
    config = Object.assign({}, config, next || {});
    return Object.assign({}, config);
  }

  /**
   * 인테리어 단계별 결제 마일스톤 생성 (기본 계약금 30% + 완공 잔금 70%, 중도금 선택 가능)
   */
  function buildInteriorMilestones(totalAmount, opts) {
    var o = opts || {};
    var total = Math.max(0, Math.round(Number(totalAmount) || 0));
    var depositPct = (o.deposit_pct !== undefined) ? Number(o.deposit_pct) : 30;
    var midPct = (o.mid_pct !== undefined) ? Number(o.mid_pct) : 0;
    var balancePct = Math.max(0, 100 - depositPct - midPct);

    var depositAmt = Math.round(total * (depositPct / 100));
    var midAmt = midPct > 0 ? Math.round(total * (midPct / 100)) : 0;
    var balanceAmt = Math.max(0, total - depositAmt - midAmt);

    var steps = [
      { step: 'DEPOSIT', label: '계약금 (' + depositPct + '%)', pct: depositPct, amount: depositAmt, hold_days: 0 }
    ];
    if (midAmt > 0) {
      steps.push({ step: 'INTERIM', label: '중도금 (' + midPct + '%)', pct: midPct, amount: midAmt, hold_days: 0 });
    }
    steps.push({ step: 'BALANCE', label: '완공 잔금 (' + balancePct + '%)', pct: balancePct, amount: balanceAmt, hold_days: 7 });
    return steps;
  }

  /**
   * 정산 확정 예정일 계산
   * - INTERIOR: 완공 후 7일 검수·자동 확정 (분쟁 시 DISPUTE_HOLD)
   * - ULTRASONIC / EQUIPMENT: 설치·시운전 완료 즉시 정산 (0일)
   */
  function calcSettlementSchedule(category, completedAtIso, disputeFlag) {
    var base = completedAtIso ? new Date(completedAtIso) : new Date();
    if (disputeFlag) {
      return { status: 'DISPUTE_HOLD', hold_days: null, release_at: null, reason: '고객 이의 제기로 관리자 검수 보류' };
    }
    if (category === 'INTERIOR') {
      var release = new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000);
      return { status: 'INSPECTION_7D', hold_days: 7, release_at: release.toISOString(), reason: '인테리어 완공 후 7일 검수·자동 확정' };
    }
    return { status: 'READY_IMMEDIATE', hold_days: 0, release_at: base.toISOString(), reason: '초음파 세척기·주방기기 설치·시운전 완료 즉시 정산' };
  }

  /**
   * 결제 요청 (PG 가맹점 키 미설정 시 안전 차단 안내 반환)
   */
  function requestPayment(req) {
    var provider = PROVIDERS[(req && req.provider) || config.provider] || PROVIDERS.TOSS;
    if (!config.clientKey && !config.siteCode) {
      return Promise.reject(new Error('PG 가맹점 키(' + provider.name + ')가 아직 등록되지 않았습니다. 계약 완료 후 키를 설정해 주세요.'));
    }
    return Promise.resolve({
      provider: provider.id,
      orderId: req.order_id,
      amount: Number(req.amount) || 0,
      status: 'READY_FOR_PG_SDK'
    });
  }

  return {
    PROVIDERS: PROVIDERS,
    configure: configure,
    buildInteriorMilestones: buildInteriorMilestones,
    calcSettlementSchedule: calcSettlementSchedule,
    requestPayment: requestPayment
  };
});
