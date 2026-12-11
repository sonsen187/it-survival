# Tiến trình phát triển — IT Survival

> **Snapshot:** 2026-12-11, sau Đợt 2 và lần thiết kế lại bộ chùy (VFX/animation, tầm đánh).
> **Baseline git:** `b1f271d` (commit gần nhất trên `origin/main` trước đợt làm việc này).
> Tài liệu này là nguồn tiến trình chính; các mục animation/model cũ trong
> [`docs/skills-report.md`](skills-report.md) chỉ còn giá trị lịch sử.

---

## 0. Trạng thái tổng quan

| Đợt | Phạm vi | Trạng thái |
|---|---|---|
| **Đợt 1** | Cảm giác đánh, combo, camera, tầm skill, sửa aim/input, HUD | **Xong** |
| **Đợt 2** | Nhân vật nam, tay không + kiếm, animation set, di chuyển, nhặt vũ khí | **Xong phần lõi, chờ playtest** |
| **Đợt 2.5** | Thiết kế lại bộ chùy: tầm đánh, nhảy nện, lốc xoáy, chuông, giảm nét thừa | **Xong, chờ playtest** |
| **Đợt 3** | Nhân vật nữ, animation chùy/hỏa, bot nhặt đồ/combo/skill, mô phỏng cân bằng | **Chưa làm** |

Đã kiểm chứng sau lần sửa cuối:

- `npm run typecheck` — pass **4/4 workspace** (sim, protocol, server, client).
- `npm test` — **43/43 pass**, 11 suite.
- Browser smoke: lobby, practice tay không/kiếm/chùy, chạy, đấm/đá, chém, HUD đổi bộ; không có lỗi tải asset (chỉ favicon 404 có sẵn).
- Browser smoke bộ chùy (2026-12-11): Lôi Đình trúng và trượt đều có hai điểm nện trước mặt; Cuồng Phong 3,5m hiển thị hai chùy trước ngực + đĩa gió ngang sát đất; Kim Thân hiện chuông có quai/núm; vòng tầm/underfoot/field đã mảnh, mờ; HUD không lỗi.

---

## 1. Đợt 1 — cảm giác chiến đấu (đã xong)

### 1.1 Đánh thường

- Bỏ hồi chiêu/GCD của đánh thường; chỉ còn **chu kỳ combo**.
- 4 nhịp riêng biệt, buffer **0,25 s**, ngừng **1 s** về nhịp 1.
- Chống huỷ đòn: nhịp sau không bắt đầu sớm hơn `cycle` tính từ đầu nhịp trước.
- Khóa di chuyển lúc vung (windup + active); sau khi trúng được di chuyển để cắt recovery, hoặc cast để cắt recovery (xem 2.9).
- Tự quay mặt về địch gần nhất trong tầm; không có địch thì không ra đòn.
- Windup 0,08–0,12 s, active 0,05 s.
- Trúng đòn chỉ còn VFX máu toé; không hitstop, không chớp trắng, không giật lùi — đang chạy hay đang combo đều không bị khựng.
- SFX tách lớp vung/trúng; thân kiếm có vệt theo quỹ đạo.

Số liệu combo hiện tại (`packages/sim/src/kits.ts`):

| Vũ khí | Tầm | Chu kỳ | Sát thương 4 nhịp (% ATK) |
|---|---|---|---|
| Tay không | 2,5 m | 0,4 s | 20 / 20 / 25 / 31 |
| Kiếm | 11 m | 0,5 s | 40 / 40 / 50 / 70 |
| Song chùy | 4 m | 0,6 s | 50 / 50 / 60 / 80 |
| Hỏa chưởng | 5 m | 0,45 s | 40 / 40 / 45 / 55 |

### 1.2 Camera, tầm, điều khiển

- Camera: cao **25,5**, lùi **17** (giảm 25% so với 34/23), FOV 50.
- Portrait tự lùi để chứa skill tầm **14 m**; mobile giảm 50% hạt.
- Tầm skill: Phi Kiếm 12, Lưỡng Nghi 11, Quán Hồng 14, Lôi Đình 11, Chấn Thiên Hống r5, Ngũ Long 11, Hỏa Xà 9, Hỏa Trận 10.
- Skill: chạm là tự nhắm địch gần nhất; giữ/kéo để chỉnh hướng/điểm; PC dùng chuột + phím 1–4.
- Không có nút né/lướt.

### 1.3 Sửa lỗi & hỗ trợ

- Toạ độ aim được đưa vào state cast; telegraph/vòng cảnh báo địch nằm đúng điểm aim.
- Hỏa Xà chạy animation ngay, không chờ server 900 ms; server quyết định trúng/trượt.
- Dấu hiệu choáng/định thân, hiệu ứng duy trì Túy Ảnh; chữ “NÉ” chỉ khi né thật.
- Hỗ trợ giả lập độ trễ `?lag=150` (client `net.ts`); **chưa có bài test tự động** cho 100–150 ms.

---

## 2. Đợt 2 — nhân vật, tay không, kiếm (đã xong phần lõi)

### 2.1 Asset nhân vật

**Nguồn (CC0):**

| Pack | Dùng cho |
|---|---|
| [Quaternius — Universal Base Characters (Standard)](https://quaternius.itch.io/universal-base-characters) | Body + tóc |
| [Quaternius — Universal Animation Library 1 & 2 (Standard)](https://quaternius.com/packs/universalanimationlibrary2.html) | Toàn bộ clip |
| [Quaternius — Modular Character Outfits: Fantasy (Standard)](https://quaternius.itch.io/modular-character-outfits-fantasy) | Tunic, quần, boot, tóc |

**Công cụ:** Blender **4.2.16 LTS** (cài bằng winget trên máy dev).

**File xuất:**

- `apps/client/public/models/wuxia_male.glb` — 13.020 verts, 10 material, 65 bone, texture WebP 512, **1,2 MB** (đã tối ưu từ file gốc ~52 MB).
- `apps/client/public/models/wuxia_anims.glb` — animation-only, **23 clip**, **1,5 MB**.

**Ngoại hình cuối (theo feedback):**

- Nam, tỉ lệ người thật (~1,82 m), low-poly, một búi tóc.
- Áo tunic có khuy giữa + đai mảnh có sẵn trên áo, quần nâu, boot.
- **Đã bỏ** váy xanh, đai lưng tự thêm, placket đỏ giữa ngực.
- Ảnh duyệt: `docs/character/{front,side,back}.png`.

**Pipeline tái tạo (không commit asset nguồn):**

- `scripts/build-wuxia-character.py` — ghép body/outfit/tóc, join skinned mesh, gắn skeleton, xuất GLB.
- `scripts/render-wuxia-character.py` — render 3 góc bằng EEVEE.
- `scripts/build-wuxia-animations.py` — import UAL1/2, tạo 2 clip đá, gom NLA, xuất `wuxia_anims.glb`.
- `scripts/optimize-wuxia.mjs` — dedup/prune/nén WebP 512.

Các script đang dùng đường dẫn tuyệt đối tới `.tmp/unpacked/...` của máy dev; muốn chạy lại trên máy khác phải tải pack và sửa path đầu file.

### 2.2 Skeleton & clip

Một skeleton Unreal 65 xương dùng chung; xương chính: `root`, `pelvis`, `spine_01..03`, `Head`, `hand_l/r`, `foot_l/r`.

23 clip:

`Idle_Loop`, `Idle_No_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop`, `Walk_Loop`,
`Punch_Jab`, `Punch_Cross`, `Kick_Side`*, `Kick_Spin`*,
`Hit_Chest`, `Hit_Knockback`, `Death01`, `PickUp_Table`, `Consume`,
`Sword_Idle`, `Sword_Regular_A`, `Sword_Regular_B`, `Sword_Regular_C`,
`Sword_Regular_Combo`, `Sword_Heavy_Combo`, `Sword_Dash`, `Sword_Block`,
`Spell_Simple_Shoot`.

`*` do repo tự author trong Blender (leg kick + root spin), vì UAL1/2 không có clip đá.

### 2.3 Mapping animation hiện tại

| Bộ | Đánh thường | Skill |
|---|---|---|
| **Tay không** | `Punch_Jab` → `Punch_Cross` → `Kick_Side` → `Kick_Spin` | — |
| **Kiếm** | `Sword_Regular_A/B/C/Combo` | Phi Kiếm: `Spell_Simple_Shoot`; Lưỡng Nghi: `Sword_Regular_A` + `Sword_Heavy_Combo`; Hộ Thể: `Sword_Block`; Quán Hồng: `Sword_Dash` |
| **Chùy** (tạm) | `Sword_Heavy_Combo`, `Sword_Regular_A/B`, `Sword_Heavy_Combo` | Lôi Đình: `Sword_Block`; Cuồng Phong: `Sword_Block`; Kim Thân: `Sword_Block`; Chấn Thiên: `Sword_Heavy_Combo` |
| **Hỏa** (tạm) | `Punch_Jab`, `Punch_Cross`, `Sword_Regular_A`, `Sword_Heavy_Combo` | Ngũ Long: `Spell_Simple_Shoot`; Hỏa Xà: `Spell_Simple_Shoot`; Túy Ảnh: `Consume`; Hỏa Trận: `Sword_Heavy_Combo` |

Chùy/hỏa **chưa có animation set riêng**; đây là placeholder có chủ đích cho tới Đợt 3.

### 2.4 Render / animation runtime

- `characters.ts` load 1 model + 1 bộ clip dùng chung; mỗi người chơi clone model.
- Full-body loop (`Idle_Loop`/`Jog_Fwd_Loop`/`Sprint_Loop`/`Walk_Loop`) + one-shot toàn thân cho đánh thường/skill/hit/death/pickup; crossfade **0,1 s**.
- Loop chọn theo tốc độ; `timeScale` = speed / stride chuẩn (Jog 3,5 m/s, Sprint 6 m/s), clamp 0,6–1,8.
- Nhân vật xoay theo `yaw` từ sim (nên 8 hướng là quay người, không dùng clip strafe), nghiêng vào cua gắt.
- Vũ khí procedural gắn `hand_r`/`hand_l`: kiếm phải; chùy cả hai; găng tay lửa cả hai.
- Model scale theo bbox về ~1,75 m, feet ở y≈0; `barY` lấy từ bbox.
- Trúng đòn không phát clip flinch và không có phản hồi làm khựng nhân vật (chỉ VFX máu toé); death/pickup dùng clip mới.
- VFX/SFX/status bar/telegraph giữ nguyên hệ cũ.

### 2.5 Di chuyển

- Loop tốc độ + `timeScale` khớp stride; không có foot sliding rõ ở 5,0–5,3 m/s.
- Tiếng bước chân theo quãng đường (main.ts).
- **Chưa làm:** bụi chân khi chạy; blend strafe thật (hiện xoay người).

### 2.6 Bắt đầu tay không & nhặt vũ khí

- Mọi người vào trận **tay không**; lobby không còn chọn kit; server bỏ qua `pick`.
- 6 điểm vũ khí trên map (2 kiếm, 2 chùy, 2 hỏa), cộng điểm hồi máu.
- Lại gần ≤1,2 m, bấm `V` (mobile: nút nhặt): dừng **1 s** rồi đổi kit.
- Vũ khí cũ rơi tại chỗ kèm **cooldown còn lại**; nhặt lại không reset.
- HP giữ **đúng tỉ lệ %** khi max HP đổi (ví dụ 500/1000 → 550/1100).
- Tay không không rơi thành loot; chết cũng không drop “tay không”.
- Bot hiện cũng vào trận tay không và **chưa nhặt vũ khí** (Đợt 3).

### 2.7 Khác yêu cầu / quyết định

| Yêu cầu | Thực tế | Lý do |
|---|---|---|
| Body dáng Regular | Body **Superhero** | Bản Standard miễn phí chỉ có Superhero; Regular nằm ở bản trả phí/source |
| Áo kiếm hiệp dài, vạt chéo, đai lưng | Tunic + quần + boot, búi tóc; đã bỏ váy/đai/placket theo feedback | Outfit pack không có áo dài; giữ low-poly, tránh clipping |
| 4 nhịp tay không có đá ngang/đá xoay | Đã tự author 2 clip trong Blender | UAL1/2 không có clip đá |
| Damage khớp frame chạm clip | Scale clip theo pha windup/active, chưa frame-perfect | Cần playtest để tinh chỉnh từng clip |
| 8 hướng có blend | Xoay người + loop tiến/lùi, lean | Skeleton pack không có strafe; sim đã quay mặt theo hướng chạy |
| Camera gần 25% | 25,5/17 đúng spec | Giữ để skill 14 m vẫn nằm trong màn hình |

### 2.8 Thiết kế lại bộ chùy (2026-12-11)

- Đánh thường: tầm **3,7m** (nhịp 4 quét 110°, **4,2m**); combo 4 nhịp giữ nguyên.
- Lôi Đình: clip `Sword_Block`; hai chùy neo trước ngực, hai đầu chùy sát nhau trước mặt khi bay; nửa cuối active nện xuống-trước, tụ lại ±0,3m ngang và cách nhân vật ~1,1m, giữ tư thế đến hết recovery; va đập đôi cách **nhân vật 1,2m về trước** (±0,32m ngang) với vết nứt/bụi/tia, bỏ sóng tròn dưới chân; rung **0,42**; hiệu ứng chạy cả khi trượt.
- Cuồng Phong: bán kính **3,5m**; clip `Sword_Block`; hai chùy neo trước ngực, chĩa thẳng trước mặt (gắn hướng theo thân), xoay **720°/s**; bỏ torus vành đất, lốc shader ngang sát đất (bán kính 2,2m, 9 dải), trong hơn; bỏ vòng windup/hit.
- Toàn bộ kit: vòng tầm/ngắm/khóa/trạng thái và vành hiệu ứng chuyển sang mảnh, mờ, alpha thấp (`RingGeometry` ≈1,2% hoặc texture mềm); vành sân lửa dùng torus tube 0,015; giữ nguyên vòng bo.
- Kim Thân: chuông dựng bằng `LatheGeometry` (thân loe, quai, núm, quả lắc), scale-in; vành chuông mảnh 0,015; bỏ hạt vàng phát mỗi frame.
- Vẫn **chưa có animation set chùy riêng**: clip wuxia là placeholder; khác biệt đến từ rig xoay/nâng chùy và VFX.

### 2.9 Sửa cảm giác đánh thường (2026-12-11)

- Đánh thường cần mục tiêu còn sống, trong tầm và nhìn thấy; không có mục tiêu thì bấm không ra đòn (bỏ kiểu vung theo hướng ngắm).
- Chỉ khóa di chuyển trong windup + active; vào recovery thì di chuyển được để cắt phần thu đòn, và nhịp đánh vẫn đúng chu kỳ combo, không nhanh hơn khi đang chạy.
- Đang chạy mà đánh xong thì loop chạy tiếp tục từ frame hiện tại thay vì tua về frame 0, hết giật animation di chuyển.
- Bỏ toàn bộ phản hồi trúng đòn gây khựng: không clip flinch, không hitstop, không chớp trắng, không giật lùi; khi trúng chỉ còn VFX máu toé, nên đang chạy hoặc đang combo không bị đơ.
- Sửa action mạng gắn nhầm animation: đòn đánh/kỹ năng của địch gần (≤4m) từng phát trên model của mình do `actorAt` ưu tiên nhân vật local; giờ `remoteAction` dùng thẳng visual của chủ action.

---

## 3. Chưa làm / việc tiếp theo

### P0 — Đợt 3 (theo yêu cầu gốc)

1. **Nhân vật nữ** dùng cùng skeleton, tóc dài, đồ kiếm hiệp; màn chọn nam/nữ trước trận.
2. **Animation set song chùy**: quét phải, quét trái, hất lên, nhảy nện + 4 skill; thay placeholder trong `kits.ts`.
3. **Animation set hỏa chưởng**: chưởng phải/trái, quét chân tạo lửa, song chưởng + 4 skill.
4. **Bot**:
   - đi nhặt vũ khí theo navmesh, giữ khoảng cách đúng tầm;
   - đánh combo 4 nhịp, dùng skill, bật phòng thủ dưới 50% HP;
   - bước ra khỏi vùng cảnh báo, chạy bo.
5. **Mô phỏng bot đấu bot 200 trận/cặp**, xuất tỉ lệ thắng + thời gian trận; mục tiêu 45–55%, trận 8–15 s.
   - Chỉnh **một** thông số mỗi lần, không quá 10%; ghi dữ liệu trước/sau.

### P1 — chất lượng còn thiếu

6. **Frame timing**: map thời điểm chạm thật của từng clip (Punch/Sword/Kick) vào `timeline.windup/active` hoặc thêm offset theo clip; hiện chỉ scale theo pha.
7. **Bụi chân** khi chạy/dừng; **pickup clip** `PickUp_Table` khi bắt đầu kênh 1 s (hiện đứng yên).
8. **Mobile**: xác nhận giảm 50% hạt trên thiết bị thật; kiểm tra UI nút nhặt.
9. **Hiệu năng thật**: đo 20 nhân vật trên GPU thật (PC); hiện mới đo trong Chromium headless (SwiftShader 29–56 FPS, không đại diện).
10. **Weapon art**: kiếm/chùy/găng hiện là mesh procedural; thay bằng model vũ khí nếu muốn khớp concept.
11. **Hitstop/aim**: rà lại cảm giác sau khi đổi skeleton; có thể cần chỉnh lại offset tay/kiếm.

### P2 — tài liệu / dọn dẹp

12. Bổ sung test tự động cho:
    - độ trễ `?lag=150` / prediction;
    - pickup đổi qua đổi lại nhiều lần;
    - bot nhặt vũ khí (khi làm Đợt 3).
13. Cân nhắc commit asset nguồn pack (rất nặng) hoặc ghi rõ link tải trong `docs/credits.md`.

---

## 4. Kiểm chứng đã chạy

| Kiểm tra | Kết quả |
|---|---|
| `npm run typecheck` | Pass 4/4 workspace |
| `npm test` | 43/43 pass, 11 suite, ~0,2–2 s |
| Browser practice tay không | Model + Idle, đấm/đá, chạy, HUD đúng |
| Browser practice kiếm | Đổi bộ, kiếm gắn tay, chém + projectile, HUD 4 skill |
| Browser lobby | “Vào trận”, không còn chọn kit; thông báo bắt đầu tay không |
| Tải asset | `wuxia_male.glb`, `wuxia_anims.glb` 200 OK; không lỗi JS |
| FPS | Headless 29–56 FPS; **chưa đo GPU thật** |

**Chưa kiểm chứng:** nhặt vũ khí trong trận live bằng tay (chỉ test sim), chết/hồi sinh, 20 người thật, mobile thật, bot nhặt đồ.

---

## 5. Cách chạy & test tay

```bash
npm install
npm run dev:server   # ws://localhost:8080
npm run dev:client   # http://localhost:5173
```

- Live: vào lobby → chờ trận → đi tìm vũ khí dưới đất → `V`.
- Practice: <http://localhost:5173/?practice> — panel phải đổi 4 bộ; nút “20 dummy” để đo tải.
- Giả lập lag: thêm `?lag=150`.
- Điều khiển: WASD, LMB/Space đánh, 1–4 skill, Tab khóa mục tiêu, V nhặt, M tắt âm.

---

## 6. Bản đồ file chính

| Khu vực | File |
|---|---|
| Schema skill | `packages/sim/src/skill.ts` |
| Dữ liệu 4 bộ | `packages/sim/src/kits.ts` |
| Cast/hit/status/damage | `packages/sim/src/abilities.ts` |
| Tick player/combo/swap/loot | `packages/sim/src/step.ts` |
| Protocol | `packages/protocol/src/index.ts` |
| Server/lobby/bot | `apps/server/src/{index,bot,nav}.ts` |
| Nhân vật/animation asset | `apps/client/src/characters.ts` |
| Render/animation/VFX | `apps/client/src/render.ts` |
| HUD/input/lobby/pickup prompt | `apps/client/src/main.ts`, `input.ts` |
| Dự đoán/net | `apps/client/src/{predict,net}.ts` |
| SFX/VFX/icon | `apps/client/src/{audio,vfx,icons}.ts` |
| Asset model | `apps/client/public/models/wuxia_*.glb` |
| Script asset | `scripts/build-wuxia-*.py`, `scripts/optimize-wuxia.mjs` |
| Ảnh duyệt | `docs/character/*.png` |

---

## 7. Rủi ro & lưu ý

- **Cùng skeleton**: model và clip phải giữ đúng tên 65 xương; thay model khác phải retarget hoặc đổi tên.
- **Clip full-body**: mọi one-shot chiếm toàn thân; nếu sau này muốn upper-body layer (vừa chạy vừa chém) phải tách track theo xương như bản KayKit cũ.
- **Timing**: clip UAL có độ dài khác timeline skill; `timeScale` bị clamp nên có thể lệch nhẹ.
- **Bot tay không**: trận hiện tại bot chỉ đấm; chưa phản ánh cân bằng vũ khí.
- **Tài liệu skill**: số liệu trong `kits.ts` là nguồn hiện hành; các mục VFX/SFX ngoài mục 4 vẫn cần đối chiếu `render.ts` khi sửa.
- **Asset CC0**: giữ credit trong `docs/credits.md`; không commit file pack gốc.

---

## 8. Mốc commit

- Baseline: `b1f271d feat: deepen combat, skills, bots, audio, and rendering`.
- Commit này: Đợt 1 + Đợt 2 (skill data-driven, nhân vật wuxia, animation, nhặt vũ khí, tài liệu tiến trình).
