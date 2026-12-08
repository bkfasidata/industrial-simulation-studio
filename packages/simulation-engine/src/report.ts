import type { Metrics } from './analytics';
import type { CollisionRecord } from './simulation';
import type { PointCheck } from './reachability';

/**
 * Simulation Report. Every section is labelled with its evidence level:
 *  SIM      — produced by the simulation engine in this run (reproducible, but a MODEL result)
 *  ESTIMATE — derived from model assumptions (e.g. predicted cycle time)
 *  PENDING  — depends on data we do not have (real controller / real machine); NOT validated
 */
export type Evidence = 'SIM' | 'ESTIMATE' | 'PENDING';
export interface ReportInput {
  projectName: string; projectVersion: string; generatedAt: string; appVersion: string;
  mode: 'kinematic' | 'physics'; collisionMode: string; devices: { id: string; name: string; type: string; adapter: string }[];
  robot?: { name: string; limitProfile: string; limitsVerified: boolean; controllerValidation: string; tool: [number, number, number]; tcpNote: string };
  teachingPoints: number; reach?: PointCheck[]; collisions: CollisionRecord[]; validation: { errors: number; warnings: number; messages: string[] };
  metrics?: Metrics; runWallMs?: number; notes?: string[];
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const f = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(d));
export const ASSUMPTIONS = [
  'Thời gian trong báo cáo là THỜI GIAN MÔ PHỎNG (Simulation Clock), không phải thời gian đo trên hệ thống thật.',
  'Profile tốc độ/gia tốc robot là giá trị mặc định chưa hiệu chỉnh với controller DOBOT.',
  'Giới hạn khớp lấy từ URDF xuất SolidWorks; chưa được đối chiếu với controller (Controller Validation Pending nếu chưa nhập dữ liệu đo).',
  'Va chạm: rời rạc theo mẫu thời gian, collider là hình đơn giản bảo thủ; không phải hệ thống an toàn được chứng nhận.',
  'Tương tác vật thể: động học (Kinematic Mode) hoặc Rapier (Hybrid Physics Mode); không mô phỏng lực kẹp, áp suất chân không, biến dạng.',
  'Không dùng thuật ngữ OEE/năng suất thực tế: chưa có đủ dữ liệu và định nghĩa.',
];
export function buildReport(r: ReportInput): { html: string; json: string; csv: string } {
  const m = r.metrics; const sec = (title: string, ev: Evidence, body: string) => `<section><h2>${esc(title)} <span class="ev ev-${ev}">${ev === 'SIM' ? 'Kết quả mô phỏng' : ev === 'ESTIMATE' ? 'Ước lượng' : 'Chưa xác minh'}</span></h2>${body}</section>`;
  const tbl = (head: string[], rows: (string | number)[][]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${x.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const reach = r.reach ? tbl(['Điểm', 'Kết quả', 'Biên giới hạn khớp (°)'], r.reach.map((p) => [p.name, p.result.status, f(p.result.minLimitMarginDeg, 1)])) + `<p>${r.reach.filter((p) => p.result.status === 'ok').length}/${r.reach.length} điểm ở trạng thái OK.</p>` : '<p>Chưa chạy kiểm tra vùng làm việc.</p>';
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Báo cáo mô phỏng — ${esc(r.projectName)}</title><style>body{font:14px/1.45 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#1b2430}h1{margin-bottom:0}h2{border-bottom:1px solid #ccd;padding-bottom:4px;margin-top:28px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd;padding:4px 8px;text-align:left}.ev{font-size:11px;padding:1px 6px;border-radius:8px;color:#fff;vertical-align:middle}.ev-SIM{background:#2a7}.ev-ESTIMATE{background:#c80}.ev-PENDING{background:#c33}.warn{background:#fff4d6;padding:8px;border-left:4px solid #c80}@media print{section{page-break-inside:avoid}}</style></head><body>
<h1>Báo cáo mô phỏng</h1><p>${esc(r.projectName)} · phiên bản dự án ${esc(r.projectVersion)} · ISS ${esc(r.appVersion)} · ${esc(r.generatedAt)}</p>
<div class="warn"><b>Lưu ý:</b> đây là kết quả của mô hình mô phỏng, chưa được kiểm chứng trên máy thật. Không dùng làm căn cứ an toàn hay cam kết năng suất.</div>
${sec('Cấu hình', 'SIM', `<p>Chế độ mô phỏng: <b>${r.mode === 'physics' ? 'Hybrid Physics' : 'Kinematic'}</b> · Collision: <b>${esc(r.collisionMode)}</b> · Teaching Points: ${r.teachingPoints}</p>${tbl(['Thiết bị', 'Loại', 'Adapter'], r.devices.map((d) => [d.name, d.type, d.adapter]))}`)}
${r.robot ? sec('Robot & động học', 'PENDING', `<p>${esc(r.robot.name)} · profile giới hạn: ${esc(r.robot.limitProfile)} (${r.robot.limitsVerified ? 'đã xác minh' : 'CHƯA xác minh'}) · TCP offset: ${r.robot.tool.join(', ')} mm</p><p><b>${esc(r.robot.controllerValidation)}</b></p><p>${esc(r.robot.tcpNote)}</p>`) : ''}
${sec('Vùng làm việc / Reachability', 'SIM', reach)}
${sec('Kiểm tra chương trình', 'SIM', `<p>${r.validation.errors} lỗi, ${r.validation.warnings} cảnh báo.</p>${r.validation.messages.length ? `<ul>${r.validation.messages.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`)}
${sec('Va chạm', 'SIM', r.collisions.length ? tbl(['t (s)', 'Đối tượng A', 'Đối tượng B', 'Xuyên (mm)', 'Chuyển động', 'Khối'], r.collisions.slice(0, 50).map((c) => [f(c.time, 3), c.a.name, c.b.name, f(c.depthMm, 1), c.motion ?? '', c.blockId ?? ''])) : '<p>Không ghi nhận va chạm (hoặc chế độ Disabled).</p>')}
${m ? sec('Thời gian chu kỳ & sản xuất', 'ESTIMATE', `<p>Tổng thời gian mô phỏng: ${f(m.totalSimTime)} s · Số chu kỳ: ${m.cycles.count} · TB ${f(m.cycles.avg)} s (min ${f(m.cycles.min)}, max ${f(m.cycles.max)})</p><p>Sản phẩm: sinh ${m.production.generated}, gắp ${m.production.picked}, đặt ${m.production.placed} · Throughput (mô phỏng): ${f(m.production.throughputPerMin)} sp/phút</p><p>Tổng thời gian chờ (hợp, không tính trùng): ${f(m.waits.total)} s${r.runWallMs !== undefined ? ` · Thời gian thực để chạy mô phỏng: ${f(r.runWallMs / 1000)} s` : ''}</p>${tbl(['Thiết bị', 'Bận (s)', 'Sử dụng (%)'], m.lanes.map((l) => [l.name, f(l.busy), f(l.utilization * 100, 1)]))}${m.bottlenecks.length ? `<h3>Ứng viên điểm nghẽn</h3>${m.bottlenecks.map((b) => `<p><b>${esc(b.target)}</b>: ${esc(b.why.join(' '))}</p>`).join('')}` : ''}`) : ''}
${sec('Giả định và giới hạn', 'SIM', `<ul>${[...ASSUMPTIONS, ...(r.notes ?? [])].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`)}</body></html>`;
  const json = JSON.stringify({ ...r, assumptions: ASSUMPTIONS, evidence: { cycleTime: 'ESTIMATE', collisions: 'SIM', reachability: 'SIM', controllerKinematics: 'PENDING' } }, null, 2);
  const rows: string[][] = [['section', 'name', 'value', 'unit'], ['config', 'mode', r.mode, ''], ['config', 'collisionMode', r.collisionMode, ''], ['config', 'teachingPoints', String(r.teachingPoints), ''], ['validation', 'errors', String(r.validation.errors), ''], ['validation', 'warnings', String(r.validation.warnings), ''], ['collision', 'count', String(r.collisions.length), '']];
  if (m) { rows.push(['cycle', 'count', String(m.cycles.count), ''], ['cycle', 'avg', f(m.cycles.avg, 4), 's'], ['cycle', 'min', f(m.cycles.min, 4), 's'], ['cycle', 'max', f(m.cycles.max, 4), 's'], ['run', 'totalSimTime', f(m.totalSimTime, 4), 's'], ['production', 'placed', String(m.production.placed), ''], ['production', 'throughput', f(m.production.throughputPerMin, 4), 'per min (sim)'], ['wait', 'union', f(m.waits.total, 4), 's']); for (const l of m.lanes) rows.push(['device', l.name, f(l.utilization * 100, 2), '% utilization']); }
  for (const p of r.reach ?? []) rows.push(['reach', p.name, p.result.status, '']);
  return { html, json, csv: rows.map((x) => x.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') };
}
