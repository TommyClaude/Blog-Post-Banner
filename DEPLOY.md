# Hướng dẫn triển khai Blog Post Banner lên server

Tài liệu cho dev team cài đặt công cụ lên server live và chuyển dữ liệu (banner, logo, style, tài khoản) từ máy đang dùng. Cấu hình chi tiết từng biến môi trường có trong [README.md](README.md#cấu-hình).

## 1. Kiến trúc trong một phút

- **Một tiến trình Node.js** (Express) phục vụ cả giao diện (React đã build sẵn) lẫn API trên **một cổng** (mặc định 3000).
- **Cơ sở dữ liệu SQLite** là một file (`app.db`). Không cần MySQL, PostgreSQL hay Redis.
- **Ảnh** (logo, file của style, ảnh tải lên, hình do AI tạo) lưu dưới dạng file trong thư mục dữ liệu.
- Toàn bộ dữ liệu nằm trong **một thư mục duy nhất**, `DATA_DIR` (mặc định `data/`):

  | Thành phần | Nội dung |
  | --- | --- |
  | `app.db` | Cơ sở dữ liệu. Khi server chạy có thêm `app.db-wal` và `app.db-shm` |
  | `files/` | Toàn bộ ảnh |
  | `secret.key` | Khóa giải mã các API key đã lưu trong mục "Cài đặt AI" |

- **Xử lý ảnh** dùng `@napi-rs/canvas` (vẽ banner, thumbnail) và `sharp` (nén PNG/JPG). Cả hai có bản dựng sẵn (prebuilt) cho Linux, không cần biên dịch.
- **Cập nhật cấu trúc database** (migration) tự chạy khi server khởi động. Không có bước migrate thủ công.

## 2. Yêu cầu server

| Hạng mục | Yêu cầu |
| --- | --- |
| Hệ điều hành | Linux x64 hoặc arm64. Khuyên dùng Debian 12 / Ubuntu 22.04+. Có thể dùng Docker trên bất kỳ máy nào chạy được Linux container. Chưa thử trên Windows Server. |
| Node.js | **22 LTS, từ 22.13 trở lên** (cần `node:sqlite`); khuyên 22.21+. Không cần nếu chạy bằng Docker. |
| CPU / RAM | Tối thiểu 1 vCPU / 1 GB RAM; khuyên **2 vCPU / 2 GB**. Lúc vẽ thumbnail và nén ảnh có thể tốn vài trăm MB. |
| Ổ đĩa | 5 GB trở lên, **ổ bền vững** (không mất khi khởi động lại hay deploy lại). Dung lượng tăng theo số banner, mỗi hình AI khoảng 0,2–1 MB. |
| Số instance | **Chỉ chạy một instance.** SQLite là file cục bộ, giới hạn lượt AI và khóa "đang tạo" nằm trong bộ nhớ tiến trình, nên không chạy nhiều bản sau load balancer. |
| HTTPS | Bắt buộc khi chạy live, qua reverse proxy (nginx, Caddy, Cloudflare…). Xem mục 6. |

### Kết nối ra Internet (outbound HTTPS, cổng 443)

| Đích | Dùng để |
| --- | --- |
| `api.anthropic.com` | Claude: đọc bài, viết tiêu đề, vẽ hình SVG, chat |
| `api.openai.com` | ChatGPT vẽ hình (nếu dùng) |
| `generativelanguage.googleapis.com` | Gemini vẽ hình (nếu dùng) |
| `api.wordpress.org`, `ps.w.org`, `s.w.org` | Tự tìm logo plugin trên WordPress.org |
| Các trang blog mà người dùng dán link | Đọc nội dung bài viết, nên cần ra được Internet chung |

Nếu server chỉ ra Internet qua proxy, xem mục "Server chỉ ra Internet được qua proxy mạng" trong README.

## 3. Lấy mã nguồn

Mã nguồn ở GitHub: `https://github.com/TommyClaude/Blog-Post-Banner`, nhánh **`main`**: đây là bản để deploy. Các lệnh `git clone` bên dưới lấy nhánh mặc định của repo; nếu nhánh mặc định chưa phải `main`, thêm `--branch main` vào lệnh clone.

Nên dùng GitHub thay vì file zip chép từ máy: file zip từ máy local thường kèm `node_modules` (biên dịch cho hệ điều hành khác), `.env` và `data/`, không dùng lại được trên server và dễ lộ thông tin.

## 4. Cài đặt

### Cách A: Docker Compose (khuyên dùng)

Cần Docker Engine 24+ và Docker Compose v2.

```bash
git clone https://github.com/TommyClaude/Blog-Post-Banner.git
```

```bash
cd Blog-Post-Banner
```

```bash
cp .env.example .env
```

Sửa `.env`:

- `TRUST_PROXY=1` khi chạy sau reverse proxy có HTTPS.
- `ADMIN_EMAIL` và `ADMIN_PASSWORD` chỉ có tác dụng khi database **chưa có tài khoản nào**. Nếu chuyển dữ liệu cũ sang (mục 5) thì đăng nhập bằng tài khoản cũ.
- API key **không** cần đặt trong `.env`. Nên nhập trong ứng dụng, mục **Cài đặt AI**, nơi key được mã hóa.

Khởi động:

```bash
docker compose up -d --build
```

Dữ liệu nằm trong Docker volume `banner-data` (gắn vào `/app/data` trong container). Kiểm tra:

```bash
curl -s http://localhost:3000/api/health
```

### Cách B: Chạy trực tiếp bằng Node.js + systemd

```bash
git clone https://github.com/TommyClaude/Blog-Post-Banner.git /opt/blog-post-banner
```

```bash
cd /opt/blog-post-banner && npm ci && npm run build
```

```bash
cp .env.example .env
```

Đặt trong `.env`: `DATA_DIR=/var/lib/blog-post-banner`, `TRUST_PROXY=1`, và các biến cần thiết khác. Tạo user chạy dịch vụ và thư mục dữ liệu:

```bash
sudo useradd --system --home /opt/blog-post-banner banner
```

```bash
sudo mkdir -p /var/lib/blog-post-banner && sudo chown banner:banner /var/lib/blog-post-banner && sudo chmod 700 /var/lib/blog-post-banner
```

File `/etc/systemd/system/blog-post-banner.service`:

```ini
[Unit]
Description=Blog Post Banner
After=network-online.target

[Service]
User=banner
WorkingDirectory=/opt/blog-post-banner
ExecStart=/usr/bin/npm start
Restart=on-failure
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now blog-post-banner
```

## 5. Chuyển dữ liệu từ máy đang dùng

### Bước 1: xuất dữ liệu (người đang dùng làm, trên máy local)

Trong thư mục dự án trên máy local (đã `git pull` bản mới nhất):

```bash
npm run export-data
```

Lệnh tạo file `banner-data-export-<ngày-giờ>.tar.gz` trong thư mục dự án, gồm:

- **Database:** tài khoản (mật khẩu được băm, không lưu dạng đọc được), style, banner cùng mọi mẫu, lịch sử chat, phiếu bình chọn, thống kê chi phí, logo thương hiệu, cài đặt AI.
- **Thư mục `files/`:** toàn bộ ảnh.

Lệnh này an toàn khi server local đang chạy. Mặc định **không** kèm API key và phiên đăng nhập. Muốn mang cả API key đã lưu sang server mới (kèm `secret.key`):

```bash
npm run export-data -- --with-keys
```

Bản xuất có kèm API key phải được gửi qua kênh bảo mật, và nên xóa đi sau khi nhập xong. Cách an toàn hơn là không kèm key, rồi dev team nhập key mới trong **Cài đặt AI** trên server live.

### Bước 2: nhập dữ liệu (dev team làm, trên server)

Nhập **trước lần khởi động đầu tiên**, hoặc dừng server trước khi nhập. Dữ liệu nhập vào sẽ thay thế toàn bộ dữ liệu đang có.

**Docker Compose:**

```bash
tar -xzf banner-data-export-*.tar.gz
```

```bash
docker compose down
```

```bash
docker run --rm -v blog-post-banner_banner-data:/data -v "$PWD/$(ls -d banner-data-export-*/ | head -1)":/import alpine sh -c "rm -rf /data/* && cp -a /import/. /data/ && rm -f /data/README.txt && chown -R 1000:1000 /data"
```

```bash
docker compose up -d
```

Tên volume có tiền tố là tên thư mục dự án (`blog-post-banner_banner-data` khi thư mục là `Blog-Post-Banner`). Xem đúng tên bằng `docker volume ls`. Container chạy bằng user `node` (uid 1000), nên lệnh trên trả quyền sở hữu cho uid 1000.

**Chạy trực tiếp (systemd):**

```bash
tar -xzf banner-data-export-*.tar.gz
```

```bash
sudo systemctl stop blog-post-banner
```

```bash
sudo rm -rf /var/lib/blog-post-banner/* && sudo cp -a banner-data-export-*/. /var/lib/blog-post-banner/ && sudo rm -f /var/lib/blog-post-banner/README.txt && sudo chown -R banner:banner /var/lib/blog-post-banner
```

```bash
sudo systemctl start blog-post-banner
```

### Bước 3: kiểm tra

1. Đăng nhập bằng tài khoản quản trị cũ. Mọi người dùng cần đăng nhập lại, vì phiên đăng nhập không được chuyển.
2. Mục **Banner của tôi** có đủ banner và thumbnail. Mục **Style** và **Logo thương hiệu** có đủ ảnh.
3. Mục **Cài đặt AI**: nhập API key nếu bản xuất không kèm key. Bấm **Kiểm tra API key** cho từng AI.
4. Tạo thử một banner từ link bài viết, rồi xuất ảnh PNG có bật nén.

## 6. Reverse proxy và HTTPS

Trong `.env` đặt `TRUST_PROXY=1`. Có ba điểm **bắt buộc** cấu hình đúng:

- **Thời gian chờ dài.** Tạo banner bằng AI là một kết nối luồng sự kiện (SSE, server-sent events) kéo dài **vài phút, có thể hơn 10 phút** ở effort cao. Server gửi tín hiệu giữ kết nối mỗi 15 giây, nhưng proxy vẫn phải cho phép kết nối sống lâu và không đệm (buffer) dữ liệu.
- **Kích thước request.** Ảnh tải lên tối đa 8 MB. Nén ảnh khi xuất gửi PNG gốc lên server, ảnh 2x có thể vài MB. Đặt giới hạn 30 MB.
- **Header** `X-Forwarded-Proto`, để cookie đăng nhập được đánh dấu chỉ gửi qua HTTPS.

Ví dụ nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name banner.example.com;
    # ssl_certificate / ssl_certificate_key ...

    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
        # AI generation streams events for several minutes.
        proxy_buffering off;
        proxy_read_timeout 1800s;
        proxy_send_timeout 1800s;
    }
}
```

Caddy tự xử lý HTTPS và không đệm SSE. Chỉ cần thêm `request_body { max_size 30MB }` nếu có giới hạn kích thước request.

Cloudflare ngắt kết nối im lặng quá 100 giây. Tín hiệu mỗi 15 giây của server giữ kết nối sống, nên chế độ proxy (đám mây cam) dùng được.

## 7. Sao lưu

- **Sao lưu trong lúc server chạy:** dùng `npm run export-data -- --with-keys`, chạy trong thư mục dự án với cùng `DATA_DIR`. Với Docker:

  ```bash
  docker compose exec -w /tmp app node --disable-warning=ExperimentalWarning /app/scripts/export-data.mjs --with-keys
  ```

  Lệnh in ra đường dẫn file `.tar.gz` bên trong container (trong `/tmp`). Chép ra ngoài bằng `docker compose cp app:<đường dẫn> .`
- **Sao lưu nguội:** dừng server, chép nguyên thư mục `DATA_DIR` (với Docker là volume `banner-data`).
- **Giữ `secret.key`:** mất file này thì các API key đã lưu không giải mã được, phải nhập lại. Mọi dữ liệu khác vẫn dùng được.
- Nên sao lưu hằng ngày và giữ một bản ở ngoài server.

## 8. Cập nhật phiên bản mới

```bash
git pull
```

Docker:

```bash
docker compose up -d --build
```

Không dùng Docker:

```bash
npm ci && npm run build && sudo systemctl restart blog-post-banner
```

Migration database tự chạy khi khởi động. Nên sao lưu (mục 7) trước mỗi lần cập nhật.

## 9. Bảo mật

- Chỉ mở cổng 443 (và 80 để chuyển hướng) ra Internet. Cổng 3000 chỉ nghe ở `127.0.0.1` hoặc mạng nội bộ: với Docker sửa dòng `ports` thành `"127.0.0.1:3000:3000"`, chạy trực tiếp thì đặt `HOST=127.0.0.1`.
- Thư mục dữ liệu (đặc biệt `secret.key` và `app.db`) và file `.env` chỉ user chạy dịch vụ đọc được.
- Không commit `.env`, `data/` và các file `banner-data-export-*` lên Git (đã có trong `.gitignore`).
- Đổi mật khẩu tài khoản quản trị sau khi cài, và tạo tài khoản riêng cho từng người trong mục **Người dùng**.
- Hạn mức chi phí từng AI mỗi tháng đặt trong **Cài đặt AI**. Khi chạm hạn mức, AI đó tự ngừng nhận yêu cầu.

## 10. Xử lý sự cố thường gặp

| Hiện tượng | Nguyên nhân thường gặp |
| --- | --- |
| Tạo banner bị ngắt giữa chừng, lỗi kết nối | Reverse proxy cắt kết nối dài hoặc đang buffer. Xem mục 6. |
| Không đăng nhập được sau khi đặt HTTPS | Thiếu `TRUST_PROXY=1` hoặc header `X-Forwarded-Proto`. Hoặc `COOKIE_SECURE=always` mà đang vào bằng http. |
| "Tính năng AI chưa được cấu hình" | Chưa nhập API key của Anthropic trong **Cài đặt AI**. |
| Logo plugin không tự tìm được | Server không ra được `api.wordpress.org` / `ps.w.org`. |
| Không đọc được link bài viết | Server không ra được Internet, hoặc trang chặn bot. Người dùng có thể dán nội dung bài viết thay cho link. |
| Lỗi khi cài `sharp` / `@napi-rs/canvas` | Kiến trúc hoặc hệ điều hành không có bản dựng sẵn. Dùng Linux x64/arm64 hoặc Docker. |
| Server không khởi động, báo lỗi `node:sqlite` | Node.js cũ hơn 22.13. |
