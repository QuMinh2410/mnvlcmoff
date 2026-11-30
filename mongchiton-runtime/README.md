# Mộng Chí Tôn local

Runtime gồm `server/`, `client/` và `resolved-data/` (dữ liệu bản đồ/cảnh/quái mà server cần).

## Chạy local

```bash
npm install
npm start
```

Mở http://127.0.0.1:3100/choi/. Tài khoản local chỉ cần tên, không dùng mật khẩu tài khoản thật.

Server lưu trạng thái ở `server/storage/state.json`. Chạy instance riêng:

```bash
PORT=32180 STATE_FILE=/tmp/mct-staging.json node server/index.cjs
```

Kiểm tra server:

```bash
curl http://127.0.0.1:3100/healthz
npm test
```

## systemd

```bash
sudo systemctl enable --now mongchiton
sudo systemctl restart mongchiton
sudo systemctl status mongchiton
journalctl -u mongchiton -f
```

Service dùng cổng 3100. Nginx (nếu có) chuyển HTTP và WebSocket về `127.0.0.1:3100`.
