# Báo cáo hệ thống kỹ năng — IT Survival

> **Cập nhật 2026-12-11:** model và animation hiện dùng bộ wuxia (`wuxia_male.glb` + `wuxia_anims.glb`, 23 clip full-body). Mục 4 (Hám Sơn Chùy) và toàn bộ vòng range/underfoot/field đã cập nhật theo lần thiết kế lại gần nhất; các mục VFX/SFX còn lại đối chiếu `render.ts` khi sửa.

Tài liệu này mô tả **đúng những gì đang chạy trong code** tại thời điểm hiện tại: số liệu, animation, VFX, SFX, icon và các hệ thống phụ trợ. Nguồn dữ liệu là `packages/sim/src/kits.ts`; phần hình/tiếng nằm trong `apps/client/src/{render,vfx,audio,icons,characters,predict}.ts` và `main.ts`.

---

## 0. Phạm vi & file

| File | Vai trò |
|---|---|
| `packages/sim/src/skill.ts` | Schema: `Timeline`, `HitDef`, `StatusDef`, `BuffDef`, `MoveDef`, `AnimDef`, `AbilityDef`, `BasicDef`, `KitDef` |
| `packages/sim/src/kits.ts` | Toàn bộ dữ liệu 3 kit, validate |
| `packages/sim/src/abilities.ts` | Máy cast 3 pha, hit shape, status, damage, field, projectile |
| `packages/sim/src/step.ts` | Tick người chơi: cooldown, di chuyển, cast, combo, swap kit |
| `packages/sim/src/types.ts` | `PlayerState`, `CastState`, `EffectState`, `MatchState` |
| `apps/client/src/predict.ts` | Dự đoán local + nội suy remote |
| `apps/client/src/render.ts` | Model, animation, telegraph, toàn bộ VFX theo ability |
| `apps/client/src/vfx.ts` | Pool hạt, vòng sóng, vệt, rune, crack, beam |
| `apps/client/src/audio.ts` | Bank SFX tổng hợp theo ability |
| `apps/client/src/icons.ts` | 18 SVG 128×128 |
| `apps/client/src/main.ts` | Nối input → sim → VFX/SFX, HUD |

---

## 1. Quy tắc chung

### 1.1 Data-driven

Mỗi kỹ năng là một object cấu hình. Engine không chứa số cứng của skill; toàn bộ tầm, hồi, timeline, sát thương, trạng thái, animation, fx, sfx, icon đều đọc từ `KITS`. Thêm/sửa skill = sửa `kits.ts` (và thêm nhánh VFX/SFX theo `id` nếu muốn hiệu ứng riêng).

### 1.2 Chỉ số

- `atk = 100` cho cả 3 kit. Sát thương = `atk × %` (70% = 70 máu trước giảm trừ).
- HP/tốc chạy: kiếm 1000/5, chùy 1300/5, hỏa 1100/5,3.

### 1.3 Cast 3 pha

Mọi đòn (kể cả đánh thường) là một cast:

| Pha | Hành vi |
|---|---|
| `windup` | Khóa di chuyển/hành động; bị choáng thì hủy, **không** mất hồi chiêu. Đánh thường cận chiến được bước tới (lunge) trong pha này. |
| `active` | Gây hit theo các mốc `at` (giây tính từ đầu active). Mặc định khóa di chuyển; `move.activeSpeed` cho phép đi chậm; `move.travel` lao/nhảy. |
| `recovery` | Nhấn di chuyển sẽ hủy phần còn lại (trừ `keepRecovery`). |

- Timeline tick = `ceil(giây × 30)`; mốc hit = `round(giây × 30)`.
- Choáng hủy windup, hủy active chỉ với kỹ năng `channel` (whirl), luôn hủy recovery.
- Định thân chỉ chặn di chuyển; vẫn đánh/cast được.

### 1.4 GCD & cooldown

- GCD **0,3s** sau khi bất kỳ đòn nào vào active.
- Cooldown bắt đầu từ **đầu pha active**, không phải lúc bấm.
- Đánh thường dùng `atkCd` riêng; kỹ năng dùng `cd[slot]`.

### 1.5 Chọn mục tiêu & auto-chase

- Đánh thường: dùng `targetId` nếu hợp lệ, nếu không chọn địch gần nhất còn sống, trong `range + PLAYER_RADIUS`, có LoS.
- Client tự chạy tới khi mục tiêu ngoài tầm: đánh thường chase theo `basic.range`, kỹ năng chase theo `ability.range` (target cast cần mục tiêu đang khóa).
- Kỹ năng `point`: điểm aim được chốt tại **đầu windup**, kẹp theo `range`.
- Kỹ năng `target` (Hỏa Xà): khóa một địch, trúng tại vị trí hiện tại của nó lúc hit; trượt nếu chết/ra khỏi tầm trước đó.

### 1.6 Vùng trúng

| Shape | Công thức |
|---|---|
| `circle` / `self` | `distance ≤ radius + PLAYER_RADIUS (0,4)` |
| `cone` | Trong `radius` và trong nửa góc `angle/2` quanh hướng cast |
| `line` | Khoảng cách tới đoạn thẳng ≤ `width/2 + 0,4`; trúng mọi địch |
| `projectile` | Quét đoạn đường bay mỗi tick; dừng ở tường/địch; `pierce` xuyên tiếp; mỗi địch trúng 1 lần/viên |
| `self` | Tròn quanh người cast tại thời điểm hit |

Ramp khoảng cách: `giá trị = base + (đích − base) × min(d / over, 1)`.

### 1.7 Trạng thái

| Kind | Tác dụng |
|---|---|
| `stun` | Không di chuyển/đánh/cast; hủy windup, hủy channel, hủy recovery |
| `root` | Không di chuyển; vẫn đánh/cast |
| `wounded` | Mọi hồi máu ×0,5 |
| `slow` | Giảm `amount` (0..1) tốc chạy trong thời gian |

- **CC diminishing**: choáng/định thân mới trong 6s kể từ lần trước → thời gian ×0,5^số lần, sàn 0,15s. Dùng chung một bộ đếm cho cả hai loại.
- `chance` roll theo từng status; `primaryOnly` chỉ áp lên mục tiêu chính của cast.

### 1.8 Thứ tự nhận đòn

`Né (evade)` → `giảm sát thương (DR)` → `khiên hấp thụ` → `HP`. Né hiện chữ “NÉ” (hit event `evaded`, amount 0).

### 1.9 Combo đánh thường

`BasicDef.hits[]` là các nhịp. `CastState.step` ghi nhịp đã dùng; `combo` tăng khi vào active; `comboReset` giây không đánh sẽ đưa về nhịp 0. Client dùng `step` để chọn clip animation và VFX nhịp 3 của chùy.

---

## 2. Pipeline client

### 2.1 Dự đoán & mạng

- Local chạy cùng engine: `tryCast`/`tryBasicAttack` → `stepPlayer` → render pose nội suy giữa 2 tick (`prevX/prevZ`, alpha = phần dư accumulator).
- Server 30Hz, snapshot 20Hz. Remote nội suy ở `now − 100ms`. Hiệu ứng dự đoán mang `cid`; server từ chối thì xóa.
- Target cast (`fire_bind`) không replay được local (prediction không có player remote) nên client đóng băng input tối đa ~900ms cho tới khi cast xuất hiện trong state server.

### 2.2 Animation

- Model: `KIT_MODEL` — cả 3 kit và tay không dùng chung `wuxia_male.glb`; animation `wuxia_anims.glb` (23 clip, CC0 Quaternius).
- Vũ khí procedural gắn xương tay (`hand_r`/`hand_l`): kiếm khí phát sáng, 2 chùy cầu vàng, găng tay lửa.
- `AnimationMixer`, crossfade **0,1s**; loop full-body theo tốc độ (Idle/Jog/Sprint/Walk), không có strafe/backpedal layer; loop chọn theo vận tốc, `timeScale` làm mượt.
- One-shot theo pha: clip `anim.windup` khi vào windup, `anim.active` khi vào active; `timeScale = clipDuration / phaseDuration`, kẹp **0,9–2,4** để đòn không bị cắt giữa chừng.
- Đánh thường: `anim.steps[]` đổi clip theo nhịp combo (xem từng kit).
- Procedural: `anim.spin` (whirl xoay 720°/s), `anim.arc` (leap nhấc model theo sin, cao 3m).
- Trúng đòn: không phát clip flinch và không có phản hồi làm khựng (không hitstop/chớp/giật lùi); chỉ VFX máu toé (hạt đỏ). Chết: `Death01` full-body.

### 2.3 VFX engine

Pool dùng chung, additive, `depthWrite:false`, không cấp phát mỗi frame:

| Pool | Số lượng | Dùng cho |
|---|---|---|
| `Particles` additive | 640 | tia lửa, mảnh sáng, lửa |
| `Particles` dust (normal) | 260 | bụi, đất, khói |
| `GroundFx` ring | 96 | vòng sóng mặt đất |
| `GroundFx` rune | 32 | trận đồ, vòng lửa |
| `GroundFx` crack | 40 | vết nứt |
| `Strips` | 512 | vệt kiếm, tia sét, ribbon, vệt lao |
| `Beams` | 24 | cột sáng (twin burst, guard) |
| `Shockwaves` / `Flashes` | động | sóng xung kích, flash |
| Sprite riêng | động | kiếm bay, rắn lửa, ghost, bướm, chữ “NÉ” |

Telegraph: mọi địch đang windup đều có vòng/cung/đường cảnh báo dưới đất trong suốt windup, màu theo ability; local có thêm preview khi giữ phím kỹ năng.

### 2.4 Telegraph, hitbox debug

- `castTelegraph`: cone → sector, line/projectile → hình chữ nhật dài, circle/self → vòng tròn, alpha nhấp nháy.
- Hitbox debug (`B` trong practice): hiện sector/rect/circle cho skill đang preview và cast đang active.

### 2.5 SFX

Web Audio tổng hợp hoàn toàn, không file:

- Mỗi lần phát: bank theo `ability` id, pitch random **±5%**.
- Nguồn: oscillator (`sine/triangle/sawtooth`) + noise (bandpass/lowpass/highpass có sweep) + reverb IR sinh tại chỗ, compressor master, giới hạn voice.
- Định vị: pan theo vị trí màn hình + level theo khoảng cách (tương đương positional audio); voice ưu tiên theo `priority`.
- Gate chống spam: 45ms cho skill, 35ms cho basic (cùng id).

### 2.6 HUD, icon, mobile

- Icon: SVG 128×128, khung bo 16, gradient nền theo `kit.color`/`color2`, nét dày 7,5.
- Skillbar: LMB + 1–4, overlay cooldown quét + số giây, GCD làm mờ, trạng thái Bị Thương/Tê Liệt/Né/DR/Khiên. Không còn thanh cast trên HUD; cast chỉ có vòng cảnh báo windup mảnh dưới đất.
- Mobile: nút tròn basic + 4 skill, giữ để xem preview, thả để cast (giống PC).
- PC: `1–4`, `LMB/Space`, `Tab` khóa mục tiêu, `V` nhặt kit, `M` tắt tiếng.

---

## 3. THÁI HƯ KIẾM TÔNG

**HP 1000 · ATK 100 · tốc 5 · màu `#3AA8FF` / `#EAF6FF` · model rogue · vũ khí kiếm khí.**

### 3.1 Lưu Vân Kiếm (`sword_basic`)

| | |
|---|---|
| Hình | `projectile`, radius 1m, speed 20 m/s |
| Tầm / chu kỳ | 11m / 0,5s |
| Sát thương | 40/40/50/70% ATK (4 nhịp) |
| Timeline | 0,1 / 0,05 / 0,35 |
| Combo | 4 nhịp; nhịp 4 nặng |

**Animation**: nhịp 0–3 `Sword_Regular_A/B/C/Combo`; crossfade 0,1s; tốc clip co theo windup 0,25s.

**VFX**
- Windup (`basicFx`): lưỡi liềm additive 1,1m tại mũi chém + 6 tia lam.
- Projectile: mesh lưỡi liềm + glow, để lại vệt `Strips` lam mờ 0,14s.
- Trúng (`hitFx`): 12 tia trắng-lam, vòng sóng 0,4→1,6m, flash 1,8, rung camera 0,06.

**SFX**: noise bandpass 3200→900 Hz (vút gió sắc) + triangle 2100→1200 + sine 150→70 (tiếng chém trầm).
**Icon**: lưỡi liềm ngang + 3 vệt mây phía sau.

### 3.2 Kinh Hồng Phi Kiếm (`sword_flying_blade`)

| | |
|---|---|
| Cast | point, tầm 12m |
| Hồi | 12s |
| Sát thương | 180% ATK |
| Timeline | 0,4 / 0,35 / 0,3; hit tại 0,3s active |
| Trạng thái | 30% choáng 1s |

**Animation**: windup + active `Spell_Simple_Shoot`.

**VFX**
- Windup: glow tay trái + hút hạt vào tay + **phi kiếm** (sword prop xoay 16 rad/s, glow trắng) bay cung tới điểm aim, để ribbon `Strips` lam; khi tới nơi cắm xuống từ độ cao 3m.
- Impact: 2 vòng sóng (2,2m trắng, 1,4m lam), vết nứt 2m, 14+8 tia sáng bắn lên, rung 0,16.
- Sau impact: mesh kiếm ẩn, hiệu ứng tan.

**SFX**: sine 2400 Hz ngân dài + triangle 3220 Hz + noise quét 2600→700 (xoẹt) + sine 120→52 trễ 0,12s (ầm trầm).
**Icon**: thanh kiếm lao chéo xuống + vòng nổ ở mũi.

### 3.3 Lưỡng Nghi Chấn (`sword_twin_burst`)

| | |
|---|---|
| Cast | point, tầm 11m |
| Hồi | 10s |
| Sát thương | 2 × 110% ATK |
| Timeline | 0,5 / 0,5 / 0,35; hit tại 0s và 0,4s |
| Trạng thái | Mỗi đợt 25% choáng 1s |

**Animation**: windup `Sword_Regular_A`, active `Sword_Heavy_Combo`.

**VFX**
- Windup: trận đồ rune 2,2m→3m xoay, alpha 0,85, hút 12 hạt xanh; telegraph vòng 3m.
- Đợt 1: cột sáng xanh đậm `0x3a5cff`, cao 6m, glow 5, sóng 3m, 14 tia, rung 0,14.
- Đợt 2: cùng vị trí, cột trắng cao 8m, sóng trắng — client phân biệt bằng bộ đếm `twinSeq`, không cần dữ liệu thêm.
- Đĩa rune dưới đất xoay chậm, opacity nhấp nháy 0,4±0,2 trước khi nổ.

**SFX**: 2 cụm giống nhau lệch 0,18s: sine 250→58 + noise 1800→400; thêm triangle 620→1240 + noise highpass 3000 (trận đồ ngân).
**Icon**: hai khối âm dương + tâm mũi kiếm.

### 3.4 Thái Hư Hộ Thể (`sword_shield`)

| | |
|---|---|
| Cast | self |
| Hồi | 20s |
| Hiệu ứng | Khiên 25% HP tối đa trong 5s |
| Timeline | 0,15 / 5 / 0,15, `free` (không khóa hành động) |

**Animation**: windup `Sword_Block`; buff không khóa nên locomotion chạy bình thường.

**VFX**
- Windup: vòng sáng dưới chân 0,7→1,2m.
- Khi bật: cầu fresnel bán trong suốt **r1,1** (alpha 0,55 ± 0,15 nhấp nháy) + **4 kiếm ảo** xoay 1,8 rad/s quanh thân.
- Khi hết/khiên vỡ: vòng sóng 1,2→2,2m + 16 mảnh sáng (hiệu ứng “vỡ kính” bằng hạt, không có mesh kính riêng).

**SFX**: 3 partial sine 660/990/1320 Hz ngân dài (chuông thanh) + noise highpass 5200 + triangle 330 Hz nền.
**Icon**: khiên tròn + thanh kiếm đứng.

### 3.5 Nhất Kiếm Quán Hồng (`sword_dash_pierce`)

| | |
|---|---|
| Cast | direction, tầm 14m |
| Hồi | 15s |
| Sát thương | 150% → 260% ATK theo `d/14` |
| Timeline | 0,6 / 0,25 / 0,4; hit cuối active |
| Trạng thái | Choáng 0,5s → 1,5s theo `d/14` |
| Di chuyển | Lao 14m, tốc 56 m/s, dừng trước vật cản |

**Animation**: windup `Sword_Dash`; model lao theo hướng.

**VFX**
- Windup: glow tay + vệt sáng sau lưng 3m.
- Active: 3 dải `Strips` (trắng 1m, lam nhạt 0,6m, lam 1,4m) dài 14m, 14 tia, flash trắng 2,6; **FOV +5°** rồi trả lại trong 0,35s (chỉ local).
- Trúng: lưỡi liềm xoay theo hướng lao, 10 tia, rung 0,1.
- Tàn dư đường thẳng mờ dần ~0,5–0,6s.

**SFX**: sawtooth 400→2400 (rít tụ lực) + noise bandpass 900→4200 (xé gió) + sine 180→58 trễ 0,12 (phập) + highpass 3000 trễ 0,14 (đuôi).
**Icon**: mũi kiếm xuyên 3 vòng tròn.

---

## 4. HÁM SƠN CHÙY MÔN

**HP 1300 · ATK 100 · tốc 5 · màu `#F2B632` / `#B5482A` · model wuxia nam · 2 chùy cầu vàng.**

**Vòng hiển thị (toàn bộ kit)**: vòng tầm/ngắm/khóa/trạng thái, vành sân lửa và viền hiệu ứng tròn dùng nét mảnh, mờ, alpha thấp; không còn viền dày. Vòng bo giữ nguyên.

### 4.1 Khai Sơn Chùy (`hammer_basic`)

| | |
|---|---|
| Hình | `cone` 90°, radius 3,7m (nhịp 4: 110°, 4,2m) |
| Tầm / chu kỳ | 3,7m / 0,30s ×3 + 0,80s |
| Sát thương | 30/30/36/90% ATK |
| Timeline | 0,07/0,05/0,18 ×3; 0,36/0,07/0,37 |
| Combo | 4 nhịp, reset sau 1s |

**Animation**: windup `Sword_Heavy_Combo`; các nhịp `Sword_Heavy_Combo`, `Sword_Regular_A/B`, `Sword_Heavy_Combo`.

**VFX**
- Vệt chém gắn xương chùy (core + 2 lớp glow) chỉ phát khi đầu chùy di chuyển trong không gian nhân vật.
- Trúng: 5 tia vàng (nhịp 4: 8), sóng 2m (2,8m), bụi đất; rung 0,08 (0,18).

**SFX**: noise lowpass 700→140 (vù nặng) + sine 110→44 (bụp) + noise bandpass 1500→300 trễ 0,03 (kim loại).
**Icon**: hai đầu chùy bắt chéo.

### 4.2 Lôi Đình Giáng Thế (`hammer_leap`)

| | |
|---|---|
| Cast | point, tầm 11m |
| Hồi | 9s |
| Sát thương | 170% ATK trong 2m |
| Timeline | 0,2 / 0,5 / 0,35; hit khi tiếp đất |
| Trạng thái | Định thân **mục tiêu chính** 1s |
| Di chuyển | Nhảy parabol tới điểm, 11m / 22 m/s, model nhấc cao 3m |

**Animation**: windup + active `Sword_Block`; `anim.arc = 3` nâng model theo `sin(π·progress)`. Cả hai chùy được neo vào một điểm cầm trước ngực (cách thân ~0,3m) nên hai đầu chùy nằm sát nhau trước mặt khi bay; nửa cuối active cả hai xoay xuống-trước, tụ lại ±0,3m ngang, cách nhân vật ~1,1m và giữ tư thế nện đến hết recovery.

**VFX**
- Windup: 6 cụm bụi; đã bỏ glow tay đứng lại tại chỗ lấy đà.
- Rời đất: bụi + glow đất nhỏ, không sóng tròn.
- Tiếp đất: hai điểm va đập cách **nhân vật hiện tại 1,2m về trước**, lệch ngang ±0,32m (khớp hai đầu chùy); mỗi điểm có vết nứt, bụi, tia, glow; rung **0,42**. Không còn sóng/vòng tròn dưới chân; hiệu ứng chạy cả khi không trúng đích.

**SFX**: sawtooth 140→34 + noise lowpass 1400→90 (rít gió) + highpass 3500 (sấm nổ).
**Icon**: chùy lao xuống + tia sét + đất nứt.

### 4.3 Cuồng Phong Loạn Vũ (`hammer_whirl`)

| | |
|---|---|
| Cast | self |
| Hồi | 12s |
| Sát thương | 6 × 50% ATK, mỗi 0,5s |
| Timeline | 0,2 / 3 / 0,4, `channel` |
| Di chuyển | 60% tốc (3 m/s), choáng thì ngắt |

**Animation**: xoay model 720°/s trong active; windup `Sword_Block`. Hai chùy được neo ở điểm cầm trước ngực và hướng theo trục thân (không theo cổ tay), nên cả hai đầu chùy luôn ở trước mặt và lộ rõ khi xoay.

**VFX**
- Windup: 9 hạt bụi hút vào + glow tay; không còn vòng đất.
- Sustain: một đĩa gió ngang shader sát đất (bán kính 2,2m, 9 dải xoắn ốc) chạy bằng `uTime`; alpha thấp, rìa mờ dần; **không có vành/torus dưới đất**, không hạt/tia/ribbon mỗi frame.
- Mỗi hit: 6 tia + rung 0,04; không sóng tròn.

**SFX**: saw 180→260 + triangle 360→520 + 2 noise bandpass quét (700→1400, 1400→500) dài 0,9s — tiếng “vù vù” lặp theo nhịp.
**Icon**: vòng xoáy + hai chùy đối xứng.

### 4.4 Bất Hoại Kim Thân (`hammer_guard`)

| | |
|---|---|
| Cast | self |
| Hồi | 20s |
| Hiệu ứng | Giảm 35% sát thương 6s + hồi ngay 10% HP tối đa |
| Timeline | 0,3 / 6 / 0,1, `free` |

**Animation**: windup `Sword_Block`; buff không khóa.

**VFX**: chuông vàng dựng bằng `LatheGeometry` (thân loe, quai + núm + quả lắc), vành miệng mảnh 1,55m (tube 0,015, alpha 0,5); thân chuông alpha 0,8 ± 0,1; lớn dần từ 0,35 lên 1 khi xuất hiện, có một sóng vành. Không phát hạt mỗi frame. Vòng trạng thái dưới chân màu vàng khi còn DR, nét mảnh/alpha thấp.

**SFX**: 3 sine 392/588/784 Hz (chuông đồng) + noise 2200 + triangle 196 Hz ngân dài.
**Icon**: chuông vàng bao bóng người.

### 4.5 Chấn Thiên Hống (`hammer_roar`)

| | |
|---|---|
| Cast | self |
| Hồi | 25s |
| Sát thương | 150% ATK trong 5m |
| Timeline | 0,5 / 0,3 / 0,4 |
| Trạng thái | Bị Thương 4s |

**Animation**: windup `Sword_Heavy_Combo`.

**VFX**: 3 vòng sóng vàng cách nhau 0,1s (`later`), mỗi vòng kéo bụi vào; 16 tia đỏ-cam; rung 0,26. Nạn nhân có vòng trạng thái đỏ dưới chân (Bị Thương).

**SFX**: 2 lớp saw 90→55 và 170→110 + triangle 320→180 + noise lowpass 500→160 + noise bandpass 900→300 trễ 0,12 — gầm trầm nhiều lớp.
**Icon**: đầu người há miệng + 3 cung sóng.

---

## 5. XÍCH DIỄM LONG BANG

**HP 1100 · ATK 100 · tốc 5,3 · màu `#FF6A1F` / `#D7261E` · model mage · găng tay lửa.**

### 5.1 Liệt Diễm Chưởng (`fire_basic`)

| | |
|---|---|
| Hình | `cone` 70°, radius 5m |
| Tầm / chu kỳ | 5m / 0,45s |
| Sát thương | 40/40/45/55% ATK (4 nhịp) |
| Timeline | 0,1 / 0,05 / 0,3 |
| Combo | 4 nhịp; nhịp 4 nặng |

**Animation**: nhịp 0–3 `Punch_Jab`, `Punch_Cross`, `Sword_Regular_A`, `Sword_Heavy_Combo`; lunge nhẹ trong windup.

**VFX**: glow bàn tay + 12 tia lửa phụt 1,1m, tàn than rơi (gravity 4). Trúng: 11 tia + glow + rung 0,05. Không có mesh bàn tay lửa riêng — hiệu ứng là cụm hạt + flash.

**SFX**: noise bandpass 1100→350 (phừng) + highpass 2500 trễ 0,03 + triangle 220 (vỗ đục).
**Icon**: bàn tay mở bốc lửa.

### 5.2 Ngũ Long Phá Không (`fire_dragon_fan`)

| | |
|---|---|
| Cast | direction, tầm 11m |
| Hồi | 9s |
| Sát thương | 5 × 70% ATK, xuyên thấu |
| Timeline | 0,45 / 0,5 / 0,35 |
| Trạng thái | Chậm 30% / 1,5s |
| Giới hạn | Tối đa 3 rồng trúng một địch mỗi lần cast (`castHits`) |

**Animation**: windup + active `Spell_Simple_Shoot`.

**VFX**
- Windup: glow 5 đầu ngón theo quạt 60°.
- Mỗi rồng: **chuỗi 7 sprite** (đầu vàng → cam → đỏ) uốn sin theo thời gian, 2 cánh low-poly vỗ 20 rad/s, đuôi khói nâu; bay 14 m/s, xuyên.
- Trúng: 12 tia lửa + sóng xanh nhạt 1,6m + rung 0,05.
- Tàn ảnh khi rồng biến mất: 6 hạt.

**SFX**: saw 70 Hz + noise lowpass 350→120 (long ngâm) + saw 180 trễ 0,1 + bandpass 700→1600 trễ 0,15 (lửa rít).
**Icon**: 5 đầu rồng xòe hình quạt.

### 5.3 Hỏa Xà Triền Thân (`fire_bind`)

| | |
|---|---|
| Cast | target, tầm 9m |
| Hồi | 14s |
| Sát thương | 120% ATK |
| Timeline | 0,3 / 0,2 / 0,3; hit tại 0,15s active |
| Trạng thái | Định thân 2s + chậm 30% 2s |

**Animation**: windup + active `Spell_Simple_Shoot`.

**VFX**
- Windup: rune dưới đất + 10 hạt lửa + **rắn lửa** (cụm glow cam/vàng) trườn tới mục tiêu.
- Impact: **3 vòng torus** quấn từ chân lên ngực (y 0,45 / 0,95 / 1,45; scale 0,85 / 1,05 / 1,25) tồn tại 700ms + rune + vết nứt + 14 tia + rung 0,1.
- Vòng trạng thái xanh dưới chân mục tiêu khi bị chậm/định thân.

**SFX**: 2 lớp noise highpass 3800/5200 (xì xì) + sine 2600 (rít) + sine 90 trễ 0,35 (chát siết).
**Icon**: rắn lửa quấn quanh cột.

### 5.4 Túy Ảnh Mê Tung (`fire_drunken_step`)

| | |
|---|---|
| Cast | self |
| Hồi | 18s |
| Hiệu ứng | +30% tốc chạy, +35% né trong 8s |
| Timeline | 0,4 / 8 / 0, `free` |

**Animation**: windup `Consume` (động tác uống).

**VFX**: khi bật — 10 giọt rượu tím + 8 tia cam, **3 bóng mờ** (silhouette sprite) xuất hiện lệch 0,09s phía sau, **6 bướm sáng** cam/vàng bay lượn 1–1,6s, chữ **“NÉ”** nổi trên đầu. Trong 8s, vòng trạng thái? Không: `evading` không tô ring; chỉ animation chạy lảo đảo (locomotion hiện có).

**SFX**: 4 tiếng “ực” sine ngắn cách 0,12s + noise lowpass 500 + triangle 180 trễ 0,35 (“khà”).
**Icon**: bầu rượu + cánh bướm.

### 5.5 Phần Địa Hỏa Trận (`fire_field`)

| | |
|---|---|
| Cast | point, tầm 10m |
| Hồi | 16s |
| Field | bán kính 3,2m, sống 5s |
| Sát thương | 35% ATK mỗi 0,5s (10 nhịp = 350%) |
| Volley | mỗi 1s bắn 1 hỏa cầu 60% vào địch gần nhất trong vành 3m ngoài |
| Timeline | 0,6 / 0,3 / 0,3 |

**Animation**: windup + active `Sword_Heavy_Combo`.

**VFX**
- Windup: vòng lửa 0,6→1,4m + 14 hạt.
- Field: đĩa rune xoay + đĩa ring vàng xoay + vành torus; vết nứt đỏ bao quanh; mỗi 0,07s phát 1 hạt lửa ở mép + 40% cơ hội bụi; lưỡi lửa nhấp nháy theo scale.
- Nổ lần đầu: rune + crack + sóng 3,36m + 18 hạt.
- Mỗi tick damage: 7 tia nhỏ tại tâm (khi có hit).
- Hỏa cầu volley: projectile sphere + glow + trail, bay 12 m/s.

**SFX**: noise lowpass 220 dài 1,2s (lửa cháy nền) + saw 90 (gầm) + mỗi hỏa cầu: highpass 2800 + triangle 300 + bandpass 900→300 (bụp).
**Icon**: vòng lửa nhìn từ trên + 3 cầu lửa văng ra.

---

## 6. Cảm giác toàn cục

- Camera: cao 25,5, lùi 17 (portrait tự lùi thêm để thấy skill 14m), FOV 50; FOV kick +5° khi dash; rung camera theo `trauma` (0,04–0,32 tùy đòn).
- Hit number: mọi hit ≥ 5 máu; hit đánh thường có tracer từ vị trí nguồn; né hiện “NÉ” (amount 0).
- Vòng trạng thái chân: vàng = DR, đỏ = Bị Thương, xanh = Tê Liệt (ưu tiên DR > wounded > slow).
- Khiên: cầu fresnel + 4 kiếm ảo (chỉ kit kiếm); vỡ → sóng + 16 mảnh.
- Chết: `Death01`, xám body, rơi kit; trong practice dùng H để hồi máu, G để hồi dummy.
- Practice: `T` vô hạn CD, `B` hitbox, `H` hồi máu, `G` hồi dummy, nút 20 dummy để đo FPS.

---

### Đợt 1 — cảm giác đánh hiện tại

- Đánh thường: 4 nhịp, không hồi chiêu/GCD, chu kỳ 0,4–0,6s, buffer 0,25s, reset combo 1s, windup 0,08–0,12s.
- Trúng đòn: chỉ VFX máu toé; không hitstop, không chớp trắng, không giật lùi nên không làm khựng animation khi đang chạy/combo.
- Mỗi nhịp có vệt vũ khí riêng; số hạt vụn giảm ~50%; SFX tách lớp vung (`basic`) và trúng (`impact`), heavy trầm và to hơn.
- Tap skill tự nhắm địch gần nhất; giữ–kéo chuột (PC) hoặc kéo trên màn hình (mobile) để tự chỉnh điểm/hướng.
- Trạng thái: CHOÁNG (vòng trắng + chữ), ĐỊNH (vòng xanh + chữ), DR vàng, Bị Thương đỏ, Tê Liệt xanh; Túy Ảnh có aura cam + bướm duy trì; “NÉ” chỉ khi né thật.
- Camera 25,5/17; portrait tự lùi theo aspect để phủ 14m; mobile giảm 50% hạt.
- Tay không: 2,5m, chu kỳ 0,4s, 20/20/25/31%, không skill; practice có nút riêng.

## 7. Giới hạn / khác biệt đáng biết

1. **Animation dùng bộ clip wuxia 23 clip** (Idle/Jog/Sprint/Walk, Punch, Kick, Sword Regular/Heavy/Combo/Dash/Block, Spell Simple Shoot, Hit/Death/PickUp/Consume). Không có keyframe riêng cho từng mô tả võ thuật; khác biệt được tạo bằng clip phù hợp + co tốc clip + xoay/nhấc/neo vũ khí procedural + VFX. Chưa có animation set riêng cho chùy và hỏa.
2. **SFX tổng hợp**, không file; mô tả trong đề được ánh xạ sang lớp oscillator/noise gần nhất. Không dùng `THREE.PositionalAudio`; dùng Web Audio pan + level + reverb (tương đương về định vị).
3. **VFX rắn lửa/rồng** là sprite/glow procedural (không model rồng/rắn); “vỡ kính” của khiên là hạt, không mesh mảnh kính.
4. **Target cast** (`fire_bind`): client chạy animation/VFX ngay, server quyết định trúng/trượt; hit không được dự đoán local.
5. Telegraph của point/target cast địch dùng đúng điểm aim snapshot từ `Pose.cast`; VFX nổ/field dùng vị trí authoritative.
6. Bản Đợt 1: đánh thường là combo 4 nhịp 11 / 4 / 5m (chu kỳ 0,5 / 0,6 / 0,45s), không hồi chiêu/GCD; dash 14m; leap 11m; roar r5; field 10m/r3,2; thêm vũ khí tay không (2,5m, 0,4s, 20/20/25/31%, không skill).

---

## 8. Kiểm chứng hiện tại

- `npm run typecheck`: pass 4 workspace.
- `npm test`: 34/34 pass (timeline, shape, status, diminishing, combo, prediction, field, fan cap).
- Browser thật (Chrome, Intel UHD 630): practice 21 nhân vật 60 FPS tại 1920×1080; online rtt 2ms, lag 0, pending 0.
