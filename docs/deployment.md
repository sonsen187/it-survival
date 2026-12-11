# Deploy

## 1. Thành phần

| Thành phần | Cách chạy |
|---|---|
| Client static | `npm -w @is/client run build` → serve `apps/client/dist` |
| Game server | `npm -w @is/server start` (ws, mặc định 8080) |
| Reverse proxy | TLS + static + `wss` (khuyến nghị) |

Server là **một process, một phòng**, tối đa 20 entity. Restart = mất trận đang chạy; không có persistence.

## 2. Build & chạy

```bash
npm ci
npm run typecheck
npm -w @is/client run build

# server
PORT=8080 npm -w @is/server start
```

Lưu ý dependency:

- `@is/server` chạy bằng `tsx`, hiện nằm trong `devDependencies`.
- `npm ci --omit=dev` sẽ **không có tsx** → server không start. Hoặc cài đủ dependency, hoặc chuyển `tsx` sang `dependencies`, hoặc bổ sung bước build server (hiện chưa có).

Chạy nền bằng systemd (ví dụ):

```ini
[Unit]
Description=IT Survival server
After=network.target

[Service]
WorkingDirectory=/srv/it-survival
Environment=PORT=8080
ExecStart=/usr/bin/npm -w @is/server start
Restart=always

[Install]
WantedBy=multi-user.target
```

## 3. Điểm quan trọng: WebSocket URL đang hardcode

`apps/client/src/net.ts`:

```ts
const WS_URL = `ws://${location.hostname}:8080`;
```

Hệ quả:

- Dev: OK (`ws://localhost:8080`).
- Production HTTPS: page là `https://...`, WebSocket `ws://...:8080` là **mixed content** → browser chặn.
- GitHub Pages/static host: không có server WebSocket → không chơi online được.

Cần một trong hai:

1. **Reverse proxy `wss` cùng domain** và sửa client:

```ts
const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
```

2. Hoặc expose `8080` với TLS riêng (phức tạp hơn, không khuyến nghị).

Sau khi sửa, build lại client.

## 4. Nginx mẫu

```nginx
server {
    listen 443 ssl;
    server_name game.example.com;

    ssl_certificate     /etc/letsencrypt/live/game.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/game.example.com/privkey.pem;

    root /srv/it-survival/apps/client/dist;

    location / {
        try_files $uri /index.html;
    }

    # khớp WS_URL mới: wss://game.example.com/ws
    location /ws {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 75s;
        proxy_send_timeout 75s;
    }

    location /models/ {
        expires 7d;
        add_header Cache-Control "public, immutable";
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
}
```

Nếu chưa sửa `WS_URL`, proxy `/ws` sẽ không được dùng; client vẫn gọi `:8080`.

## 5. Biến môi trường

| Biến | Mặc định | Ghi chú |
|---|---|---|
| `PORT` | `8080` | Chỉ server dùng |
| `NODE_ENV` | — | Không bắt buộc; code không phụ thuộc |

Không có secret/API key trong repo hay client.

## 6. Static host

- `apps/client/dist` chứa `index.html`, asset hash, và `models/*.glb`.
- Có thể serve bằng Nginx/Caddy/Cloudflare Pages **cho phần static**, nhưng online vẫn cần WebSocket server.
- Bật nén/gzip/brotli cho JS/CSS; GLB đã nén sẵn, không cần gzip lại.
- Model + animation ~2,7 MB (`wuxia_male.glb` + `wuxia_anims.glb`); cache dài hạn để tránh tải lại.

## 7. Vận hành

- Log server: `[join]`, `[leave]`, `[match] start/end`, lỗi rate limit (đóng 1008).
- Health check: mở TCP tới `PORT` hoặc thử WebSocket; server không có HTTP health endpoint.
- Restart làm rớt toàn bộ kết nối; client không auto-reconnect — người chơi phải reload.
- 20 người/phòng; bot chạy cùng process; CPU chủ yếu ở tick 30Hz + bot.
- Một process không scale ngang; muốn nhiều phòng cần room manager/sharding (chưa có).

## 8. Checklist trước khi public

- [ ] `npm run typecheck` pass.
- [ ] `npm -w @is/client run build` pass.
- [ ] Sửa `WS_URL` sang `wss` + proxy (nếu HTTPS).
- [ ] Server chạy sau proxy, không expose 8080 trực tiếp nếu có thể.
- [ ] Kiểm tra `wss` kết nối được, join/lobby/trận hoạt động.
- [ ] Build production không có `__m0`, không có `.map`.
- [ ] Cache model/asset đúng.
- [ ] Log + restart policy.
- [ ] Nếu public: rate limit/IP limit ở proxy, cân nhắc TLS, account/rank (xem [security](security.md)).
