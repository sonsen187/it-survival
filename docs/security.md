# Bảo mật & chống gian lận

## 1. Nguyên tắc

Trong browser, **client là untrusted**: người chơi luôn mở được DevTools, sửa JS, tự gửi WebSocket. Không thể “khóa console” hay chặn zoom. Vì vậy:

- Server là nguồn sự thật cho vị trí, cooldown, damage, trúng/trượt, loot, zone.
- Client chỉ gửi **ý định**.
- Giới hạn **thông tin** gửi xuống (AOI) để zoom/wallhack không lộ thêm.
- Giới hạn tần suất/kích thước message để chống spam/DoS.
- Không đặt secret trong client.

## 2. Đã triển khai

| Rủi ro | Cách chặn | Vị trí |
|---|---|---|
| Tốc độ/teleport bằng burst input | Server xử lý **1 input/tick**; queue tối đa 3 | `sim/step.ts`, `server/index.ts` |
| Spam message | Token bucket 120, refill 60/s; vượt → `1008 'rate'` | `server/index.ts` |
| Frame JSON quá lớn | `maxPayload: 4096` → `1009` | `server/index.ts` |
| Wallhack / zoom | AOI 72m cho player/effect/loot/hit; self luôn gửi; stealth ẩn; kill/zone global | `server/index.ts` |
| Sửa damage/cooldown | Toàn bộ tính trong sim server | `packages/sim` |
| Cast vượt tầm | Server kẹp điểm cast theo `range` | `abilities.ts` `tryCast` |
| Basic target giả | `targetId` chỉ dùng nếu còn sống, trong tầm, có LoS; không hợp lệ hoặc thiếu mục tiêu thì **từ chối đòn** (không đánh theo hướng ngắm) | `abilities.ts` `tryBasicAttack` |
| Bắn xuyên tường | Projectile dừng khi vào box; melee/basic kiểm tra `segmentBlocked` | `abilities.ts`, `collision.ts` |
| Tên chứa HTML/XSS | Sanitize `< > & " '` + control char, cắt 24; kết quả render bằng `textContent`/DOM | `server/index.ts`, `client/main.ts` |
| Lộ debug ở production | `__m0`, `__practice`, `?lag`, `?cam`, `?fps` chỉ DEV; `sourcemap: false` | `client/main.ts`, `net.ts`, `render.ts`, `vite.config.ts` |
| Di chuyển nhanh | Vector input chuẩn hóa, gia tốc giới hạn, collision, biên map | `step.ts` |

### Input budget

- Mỗi tick mỗi người chỉ tiêu thụ một input; input dư nằm queue.
- Queue cap 3; input cũ bị bỏ khi tràn.
- Client bình thường gửi 30Hz; burst không nhân tốc độ.

### AOI

- `players`: self luôn có; người khác trong 72m và không stealth.
- `effects`, `loot`, `hits`: lọc 72m.
- `kills`, `zone`, `alive`: global.
- Client không nhận dữ liệu ngoài AOI, nên zoom camera hay sửa fog cũng không thấy thêm.

### Debug & build

- `window.__m0` và `window.__practice` chỉ gán khi `import.meta.env.DEV`.
- `?lag`, `?cam`, `?fps=uncapped` chỉ có tác dụng ở DEV.
- Vite build `sourcemap: false`.
- Bundle production không còn `__m0` (dead branch bị loại).

## 3. Kiểm chứng

### Sim input budget

Tạo match 1 người, queue 3 input `moveX=1`, gọi `stepMatch` một lần:

- dịch chuyển phải bằng đúng 1 tick (không phải 3×);
- queue còn 2 input.

### WebSocket

Script `ws` tạm:

- join tên `<img src=x onerror=...>` → lobby trả tên đã sanitize (không còn `< >`, ≤24 ký tự);
- nhận snapshot: self luôn có; mọi player/effect/loot/hit khác cách self ≤72m;
- gửi 400 ping dồn → server đóng `1008`;
- gửi frame 5000 byte → đóng `1009`.

### Build production

- `window.__m0 === undefined`;
- `?lag=150` vẫn hiển thị `lag 0ms`;
- bundle không chứa `__m0`, không có file `.map`.

## 4. Giới hạn

- **Không thể chặn DevTools/console/zoom trình duyệt.** Chỉ giảm lợi thế bằng AOI và server authority.
- **Aimbot/macro/automation**: client gửi aim; server không phân biệt người/thuật toán. Có thể thêm giới hạn tốc quay, heuristic (yaw delta, độ chính xác, interval) và replay log; chưa có.
- **Không có lag-compensation rewind**: hit dùng vị trí hiện tại.
- **Không có account/auth**: ai biết URL đều join được; tên không duy nhất.
- **Không có rank/kinh tế**: nếu thêm, phải có kết quả server-side + chống giả lập.
- **Một process**: spam ảnh hưởng cả phòng; rate limit giảm nhưng không chống DDoS ở tầng mạng.
- **WebSocket không TLS** trong dev; production nên dùng `wss` qua reverse proxy.

## 5. Nếu làm competitive

Tối thiểu:

1. Tài khoản + session token; server gán danh tính, không tin `name` client.
2. Kết quả trận lưu server-side; client không gửi stats.
3. Replay/log input để điều tra; flag bất thường (tốc quay, tỉ lệ trúng, interval).
4. TLS + rate limit ở proxy; giới hạn connection/IP.
5. Cân nhắc tách room/process, matchmaking, sharding.
6. Vẫn không chống được cheat tinh vi trên máy người chơi; chỉ giảm thiểu.

## 6. Checklist deploy

- [ ] Chạy sau reverse proxy TLS; không expose port 8080 trực tiếp nếu có thể.
- [ ] Client dùng `wss://` (sửa `apps/client/src/net.ts` hoặc proxy).
- [ ] Build production (`sourcemap: false`) và kiểm tra không có `__m0`.
- [ ] Xác nhận AOI/rate limit còn đúng sau khi sửa server.
- [ ] Log join/leave/match; theo dõi lỗi rate limit.
- [ ] Nếu public: cân nhắc giới hạn connection/IP ở proxy.
