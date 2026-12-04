# Blog Post Banner

Công cụ thiết kế banner cho bài blog. Mỗi banner thuộc về một **style** (bộ quy tắc thiết kế do quản trị viên định nghĩa), được chỉnh trên canvas, và có thể nhờ AI vẽ theo hai cách: dán link bài viết để AI tự làm (chế độ tự động), hoặc trò chuyện với AI để sửa từng chi tiết (chế độ chat).

## Tính năng

- **Style**: mỗi style gồm lời định nghĩa phong cách viết cho AI, kích thước banner, padding nội dung, font, bảng màu, danh sách category badge, logo và các banner mẫu để AI tham khảo, cùng một bố cục mẫu mà mọi banner mới bắt đầu từ đó. Hai style được cài sẵn: **NinjaTeam** (1200 × 628px, nền pastel nhạt, tiêu đề tối màu, vạch và nhãn category cùng một màu nhấn, 10 bảng màu, 5 banner mẫu) và **YayCommerce**. Style YayCommerce (1200 × 628px, padding 108/80/53/80, font Poppins, 22 bảng màu, logo YayCommerce và ba kiểu logo Woo, 12 banner mẫu).
- **Canvas**: chọn, kéo, đổi kích thước phần tử; sửa chữ ngay trên banner (nhấp đúp); đổi font, cỡ chữ, màu; đổi cả bảng màu bằng một cú nhấp; thêm chữ, hình khối, ảnh, logo; đổi màu từng mảng trong hình minh họa AI vẽ; hoàn tác và làm lại; xuất PNG, PNG nét gấp đôi hoặc JPG.
- **Chế độ tự động**: dán link bài viết (hoặc dán nội dung nếu trang không đọc được). AI đọc bài, viết tiêu đề, chọn category và vẽ hình minh họa đúng style. Chưa ưng thì bấm **Tạo mẫu khác**; các mẫu cũ vẫn nằm ở dải "Các mẫu" bên dưới.
- **Màu nền theo nội dung**: ở chế độ tự động, AI nhận ra màu thương hiệu của chủ đề bài viết (ví dụ tím WooCommerce và xanh lá Shopify cho bài "Migrate from Shopify to WooCommerce") rồi lấy làm màu nền; các màu còn lại hiện ở cột "Thuộc tính" để đổi bằng một cú nhấp.
- **Mẫu từ nhiều model**: ngoài mẫu Claude vẽ, mỗi lần tạo có thể thêm một mẫu với hình của ChatGPT (OpenAI) và một mẫu với hình của Gemini; mỗi mẫu có màu nền riêng hợp với nội dung, và bạn chọn mẫu ưng nhất ở dải "Các mẫu".
- **Chế độ chat**: trao đổi với AI về chính mẫu đang mở, kể cả mẫu vừa tạo ở chế độ tự động. AI sửa trực tiếp trên banner (đổi chữ, màu, vị trí, vẽ lại hình minh họa, thêm hoặc xóa phần tử); mỗi lượt chat hoàn tác được bằng một lần Ctrl+Z.
- **Tiếng Việt và tiếng Anh**: nút VI / EN ở góc trên bên phải đổi ngôn ngữ giao diện, kể cả thông báo của máy chủ và mô tả hình AI viết. Lần đầu theo ngôn ngữ của trình duyệt.
- **Giao diện sáng và tối**: nút mặt trăng / mặt trời ở góc trên bên phải chuyển giữa hai chế độ; lựa chọn được nhớ trên trình duyệt, lần đầu theo cài đặt của hệ điều hành.
- **Quản trị**: tạo, sửa, khóa, xóa người dùng; xem mỗi người đã tạo bao nhiêu banner, bao nhiêu ảnh, dùng AI bao nhiêu lượt, và xem từng ảnh của họ; tạo và chỉnh sửa style; nhập API key của các nhà cung cấp AI và xem chi phí đã dùng.

## Chạy trên máy của bạn

Cần Node.js 22.13 trở lên.

```bash
npm install
```

Các tính năng AI cần API key. Cách đơn giản nhất: chạy ứng dụng, đăng nhập bằng tài khoản quản trị rồi dán API key vào mục **Cài đặt AI**, không cần sửa file nào. Trên máy cá nhân cũng có thể đăng nhập Anthropic một lần bằng trình duyệt:

```bash
ant auth login   # or set ANTHROPIC_API_KEY
```

```bash
npm run dev
```

Mở http://localhost:5173.

Lần chạy đầu tiên, server tạo tài khoản quản trị với email `admin@example.com` và **in mật khẩu ngẫu nhiên ra terminal, chỉ một lần**. Muốn tự chọn thì đặt `ADMIN_EMAIL` và `ADMIN_PASSWORD` trong `.env` trước lần chạy đầu. Hai biến này chỉ được đọc khi cơ sở dữ liệu chưa có người dùng nào.

## Triển khai

### Docker Compose

```bash
cp .env.example .env
```

Điền `ADMIN_EMAIL` và `ADMIN_PASSWORD` trong `.env` (API key nhập sau trong mục "Cài đặt AI" của ứng dụng), rồi:

```bash
docker compose up -d --build
```

Mở `http://<địa chỉ server>:3000` (đổi cổng bằng `PORT` trong `.env`). Cơ sở dữ liệu và file tải lên nằm trong volume `banner-data`.

### Không dùng Docker

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

Server đọc cấu hình từ file `.env` ở thư mục gốc và phục vụ cả giao diện lẫn API (giao diện lập trình) trên cùng một cổng.

### Chạy sau reverse proxy và HTTPS

Đặt công cụ sau nginx, Caddy hoặc bộ cân bằng tải có HTTPS, và đặt `TRUST_PROXY=1` để server nhận biết yêu cầu đến qua HTTPS (cookie đăng nhập khi đó được đánh dấu chỉ gửi qua HTTPS).

### Server chỉ ra Internet được qua proxy mạng

Đặt `NODE_USE_ENV_PROXY=1` cùng `HTTPS_PROXY=http://<proxy>:<cổng>` trong **môi trường của tiến trình** (cần Node.js 22.21 trở lên). Với Docker Compose, ghi hai dòng này vào `.env` là đủ. Với `npm start`, phải đặt ngoài shell (ví dụ `NODE_USE_ENV_PROXY=1 HTTPS_PROXY=... npm start`), vì Node đọc biến này trước khi đọc file `.env`; server sẽ in cảnh báo nếu biến chưa có hiệu lực.

## Cấu hình

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | (trống) | API key của Anthropic, dùng khi chưa nhập API key trong mục "Cài đặt AI". Không có API key nào thì chế độ tự động và chat bị tắt, phần còn lại vẫn dùng được. |
| `OPENAI_API_KEY`, `GEMINI_API_KEY` | (trống) | API key của OpenAI và Gemini, dùng khi chưa nhập trong mục "Cài đặt AI". |
| `ANTHROPIC_MODEL` | `claude-opus-5-5` | Model đọc bài, viết tiêu đề và vẽ hình, dùng khi chưa đổi trong mục "Cài đặt AI". |
| `AI_EFFORT` | `medium` | Mức suy luận mặc định của Claude: `low`, `medium`, `high`, `xhigh`, `max`; `none` để không gửi tham số này. Mức chọn ở ô **Effort** trong trang Cài đặt AI được ưu tiên hơn. |
| `AI_FALLBACKS` | `on` | Khi bộ lọc an toàn từ chối một yêu cầu, API tự thử lại bằng model do Anthropic đề xuất. Đặt `off` để nhận thông báo từ chối thay vì thử lại. |
| `AI_HOURLY_LIMIT` | `60` | Số yêu cầu AI mỗi người dùng được gửi trong một giờ. |
| `AI_MAX_REFERENCES` | `12` | Số banner mẫu của style được gửi cho model xem (0 đến 16). |
| `ADMIN_EMAIL` | `admin@example.com` | Email tài khoản quản trị đầu tiên. |
| `ADMIN_PASSWORD` | (ngẫu nhiên) | Mật khẩu tài khoản quản trị đầu tiên. Bỏ trống thì server tạo mật khẩu ngẫu nhiên và in ra log một lần. |
| `PORT` | `3000` | Cổng server. |
| `HOST` | `0.0.0.0` | Địa chỉ server lắng nghe. |
| `DATA_DIR` | `data` | Thư mục chứa cơ sở dữ liệu và file tải lên. |
| `TRUST_PROXY` | `0` | Đặt `1` khi chạy sau reverse proxy. |
| `COOKIE_SECURE` | `auto` | Cờ "chỉ gửi qua HTTPS" của cookie đăng nhập: `auto`, `always` hoặc `never`. |
| `SESSION_DAYS` | `30` | Số ngày một lần đăng nhập còn hiệu lực. |

## Hướng dẫn sử dụng nhanh

**Tạo banner.** Ở trang "Banner của tôi" bấm **Tạo banner mới**, chọn style. Banner mở ra với bố cục mẫu của style.

**Chỉnh trên canvas.** Nhấp một phần tử để chỉnh ở cột "Thuộc tính"; nhấp đúp vào chữ để sửa trực tiếp. Khi kéo, khung căn lề (padding của style) hiện ra và phần tử bắt dính vào các cạnh; giữ Alt để tắt bắt dính. Phím tắt: Ctrl+Z hoàn tác, Ctrl+Shift+Z làm lại, Ctrl+D nhân bản, Delete xóa, phím mũi tên dịch 1px (giữ Shift: 10px). Mọi thay đổi được lưu tự động.

**Chế độ tự động.** Ở tab "Tự động", dán link bài viết rồi bấm **Tạo banner**. Mỗi lần bấm **Tạo mẫu khác** sinh thêm một mẫu với ý tưởng và màu khác; có thể chọn giữ tiêu đề hiện tại. Màu nền luôn do AI chọn theo nội dung bài viết; đổi lại bằng bảng màu ở cột "Thuộc tính" nếu muốn.

**Mẫu từ nhiều model.** Khi quản trị viên đã nhập API key của OpenAI hoặc Gemini, tab "Tự động" có thêm các ô chọn "Tạo thêm mẫu với hình của…". Claude luôn tạo một mẫu với hình vector (đổi màu được từng mảng). Mỗi model được chọn tạo thêm một mẫu: cùng tiêu đề và category, hình do model đó vẽ (đã tách nền) và một màu nền khác lấy từ các màu hợp nội dung. Mọi mẫu nằm ở dải "Các mẫu" bên dưới banner; bấm vào mẫu để chọn.

**So sánh hai model.** Trong "Cài đặt AI", mỗi nhà cung cấp có ô **Model thứ 2 để so sánh**. Khi chọn, tab "Tự động" có thêm lựa chọn tạo mẫu bằng model đó; với Claude, model thứ 2 tự làm cả một thiết kế từ cùng bài viết. Nhãn dưới mẫu ghi rõ model (ví dụ "Claude Opus 5.5" và "Claude Fable 5.2"), và mỗi mẫu tính chi phí theo model của nó.

**Chế độ chat.** Ở tab "Chat với AI", mô tả điều muốn sửa, ví dụ "đổi nền sang tím, tiêu đề ngắn lại còn hai dòng" hoặc "vẽ lại hình minh họa theo hướng giỏ hàng và mã giảm giá". AI sửa trên mẫu đang mở. Muốn AI làm theo một hình có sẵn, bấm biểu tượng hình bên dưới ô nhập, dán (Ctrl+V) hoặc kéo hình vào ô chat; mỗi tin nhắn đính kèm tối đa 4 hình.

**Xuất ảnh.** Nút **Xuất ảnh** cho PNG đúng kích thước, PNG nét gấp đôi và JPG.

**Quản trị người dùng.** Mục "Người dùng": thêm, sửa, khóa, xóa tài khoản; cột số liệu cho biết mỗi người có bao nhiêu banner, bao nhiêu ảnh, bao nhiêu lượt dùng AI; **Xem ảnh** mở toàn bộ ảnh của người đó. Xóa người dùng sẽ xóa cả banner của họ; nếu chỉ muốn chặn đăng nhập thì khóa tài khoản.

**Logo thương hiệu (quản trị).** Khi bài viết nói về một sản phẩm hay nền tảng (Shopify, Stripe, Elementor…), AI đặt logo thật của thương hiệu đó lên banner, cạnh hình minh họa, thay vì tự vẽ. Công cụ tìm các thương hiệu được nhắc trong tiêu đề, hoặc nhắc nhiều lần trong bài, rồi lấy logo theo thứ tự:

1. Logo trong mục **Logo thương hiệu**: quản trị viên tải lên logo chính thức (SVG hoặc PNG nền trong suốt) kèm các tên gọi khác. Đây là nguồn đẹp và chính xác nhất.
2. Nếu thư viện chưa có: biểu tượng tự tạo từ bộ Simple Icons (khoảng 3.400 thương hiệu, dữ liệu CC0), vẽ thành ô vuông bo góc màu thương hiệu như icon ứng dụng. Một số thương hiệu (Amazon, Canva, Magento…) không có trong bộ này và cần thêm vào thư viện.
3. Nếu vẫn chưa có: icon của plugin trên thư mục WordPress.org (YayMail, FileBird, Yoast SEO…). AI chỉ cần nêu tên sản phẩm; công cụ tìm plugin có đúng tên đó, tải icon về và lưu vào thư viện để lần sau dùng ngay. Không cần khai báo trước. Ô **Nhập hàng loạt** trên trang thư viện nạp sẵn nhiều tên một lúc nếu muốn xem trước.

Với icon dạng ảnh động (GIF) trên WordPress.org, công cụ lấy khung hình cuối (nơi hoạt ảnh dừng lại ở logo). Icon vuông được bo tròn góc như icon ứng dụng; icon tròn hoặc có hình dạng riêng giữ nguyên. Tên sản phẩm viết kiểu CamelCase trong tiêu đề (YayMail, FileBird…) được tra trước khi AI vẽ, và màu chủ đạo của logo được gửi cho AI để chọn màu nền theo đúng thương hiệu.

Màu nền sáng (như vàng YayMail) được giữ nguyên màu: tiêu đề tự chuyển sang màu tối và badge thành nền trắng, vì chữ trắng trên vàng sáng gần như không đọc được. Style YayCommerce có thêm các tông vàng: vàng nghệ, vàng mù tạt, vàng đồng (giữ chữ trắng) và vàng YayCommerce, vàng chanh nhạt (chữ tối).

Ô "AI sẽ dùng logo nào?" cho biết trước logo AI sẽ lấy cho một tên thương hiệu. Ở tab "Chat với AI", có thể nhờ "thêm logo Stripe" và AI tự tìm logo. Logo thương hiệu thuộc về chủ sở hữu của nó; hãy dùng theo hướng dẫn thương hiệu của họ.

**Cài đặt AI (quản trị).** Mục "Cài đặt AI" có ba tab, mỗi tab một nhà cung cấp: Claude (Anthropic), ChatGPT (OpenAI) và Gemini (Google). Trên tab có chấm báo đã có API key hay chưa và số tiền đã dùng trong tháng. Với mỗi nhà cung cấp: dán API key (có link mở trang tạo API key của nhà cung cấp), bấm **Kiểm tra API key** (không tốn phí), chọn model trong danh sách, đặt hạn mức tháng (mặc định $200 cho Claude, $100 cho OpenAI và Gemini). Khi chi phí ước tính của tháng chạm hạn mức, công cụ ngừng gọi nhà cung cấp đó cho đến đầu tháng sau hoặc đến khi quản trị viên nâng hạn mức. Bảng bên dưới cho biết số lượt gọi, số token, số ảnh và chi phí ước tính của tháng này và từ trước đến nay, cùng số banner hoặc số ảnh hạn mức còn trả được. Lưu ý:

- Chi phí là số ước tính (số token của từng lần gọi nhân với giá mỗi triệu token; sửa được giá nếu nhà cung cấp đổi giá). Các nhà cung cấp không cho xem số dư tài khoản qua API key, nên số dư thật phải xem ở trang thanh toán của họ (có link trong từng thẻ).
- API key được mã hóa trước khi lưu vào cơ sở dữ liệu, bằng mã bí mật trong file `secret.key` của `DATA_DIR`, và không bao giờ hiển thị lại. Khi sao lưu hoặc chuyển máy chủ phải mang theo cả file này, nếu không sẽ phải nhập lại API key.

**Quản trị style.** Mục "Style" → **Tạo style mới** (trống hoặc sao chép từ style có sẵn). Trang chỉnh style có ba tab:

- *Định nghĩa*: lời dặn cho AI (viết như đang dặn một designer), kích thước, padding, font, bề rộng và số dòng tối đa của tiêu đề, vùng dành cho hình minh họa.
- *Màu & category*: các bảng màu (nền, tiêu đề, nền badge, chữ badge) và các nhãn category kèm gợi ý khi nào dùng.
- *Logo & ảnh mẫu*: logo và ảnh của style (kèm mô tả để AI biết khi nào dùng), và các banner mẫu AI nhìn để bắt chước phong cách.

Phần giữa là bố cục mẫu, chỉnh như một banner thường. Bố cục mới chỉ áp dụng cho banner tạo sau khi lưu; định nghĩa, bảng màu và logo áp dụng ngay cho cả banner đã có.

## Ghi chú về style YayCommerce

- Tiêu đề và badge dùng Poppins. **Poppins không có dấu tiếng Việt**: tiêu đề tiếng Việt nên dùng Be Vietnam Pro, Inter, Montserrat hoặc Playfair Display (chọn ở cột "Thuộc tính", hoặc đổi font của cả style).
- Bố cục mẫu bám đúng padding 108/80/53/80: logo, tiêu đề và badge thẳng hàng ở mép trái 80px, logo bắt đầu ở 108px từ mép trên, đáy badge cách mép dưới 53px. Vùng hình minh họa bắt đầu ở lề trên và được căn giữa theo chiều dọc của banner, nên khoảng trống trên và dưới hình bằng nhau. Tiêu đề do AI viết được đặt chính giữa logo và badge, dù hai hay ba dòng. Cỡ chữ và khoảng cách dòng đo từ 12 banner mẫu. Trong các banner mẫu, logo tròn nằm cao hơn padding (72,75px) và badge thấp hơn (cách mép dưới 46,75px); bố cục mẫu không theo hai chỗ lệch đó.
- Ba kiểu logo Woo có mã `woo-1` (icon vuông), `woo-2` (icon tròn), `woo-3` (chữ tím) và thêm `woo-3-white` (chữ trắng, tạo từ kiểu 3 để đặt trên nền đậm).

## Ghi chú về style NinjaTeam

- Bố cục mẫu bám padding 86/80/72/80, logo thẳng mép trái với tiêu đề (trong banner mẫu logo thụt vào 15px).
- Logo mặc định là biểu tượng ninja tròn như trong các banner mẫu; logo đầy đủ có chữ "NINJA TEAM" màu xám đậm cũng có sẵn (chọn ở cột "Thuộc tính" khi nhấp vào logo). Các bản logo chữ trắng không được đưa vào vì không đọc được trên nền pastel.
- Nhãn category không có khung nền: nó và vạch ngang phía trên dùng chung một màu nhấn, và đổi theo khi đổi bảng màu.
- Các banner mẫu đặt tiêu đề ở ba cỡ chữ khác nhau (khoảng 48,5px, 50px và 54px); bố cục mẫu dùng 50px. Tiêu đề dài sẽ tự thu nhỏ.
- Logo Woo dùng chung file với style YayCommerce (kiểu logo mới); kiểu logo Woo cũ hình bong bóng trong banner mẫu không có trong file bạn gửi. Tải lên ở trang chỉnh style nếu muốn dùng.

## Dữ liệu và sao lưu

Toàn bộ dữ liệu nằm trong `DATA_DIR`: file cơ sở dữ liệu SQLite `app.db` (kèm `app.db-wal`, `app.db-shm` khi server đang chạy), thư mục `files/` chứa ảnh tải lên và file `secret.key` dùng để giải mã các API key đã lưu. Sao lưu bằng cách dừng server rồi chép cả thư mục; với Docker là volume `banner-data`.

## Kiểm thử

```bash
npm test
```

```bash
npm run typecheck
```

## Cấu trúc mã nguồn

```
shared/        Mô hình banner, bộ dàn chữ và bộ vẽ canvas dùng chung cho trình duyệt và server
server/src/    API, đăng nhập, lưu trữ, bộ vẽ phía server, phần AI (ai/)
server/seed/   Logo và banner mẫu của hai style cài sẵn
client/src/    Giao diện: trình chỉnh sửa (editor/), các trang (pages/)
tests/         Kiểm thử tự động
```

Banner được vẽ bởi cùng một đoạn mã ở trình duyệt và ở server (ảnh thu nhỏ, ảnh AI xem lại, ảnh quản trị viên tải về), với cùng các file font, nên hai bên cho kết quả giống nhau.

## Bình chọn mẫu

Trên thanh "Các mẫu", mỗi mẫu do AI thiết kế có nút 👍 / 👎 ở góc ảnh (bấm lại để bỏ phiếu). Trang **Cài đặt AI** có bảng **Bình chọn mẫu**: theo từng AI và model, số mẫu đã tạo, số 👍 / 👎 và tỉ lệ thích (dưới 5 phiếu thì hiện mờ vì chưa đủ để kết luận). Dựa vào đó để chọn model chính và model so sánh trong cài đặt của từng AI ("Không dùng" để bỏ model so sánh). Phiếu được lưu riêng nên xóa mẫu hay banner không làm mất số liệu; model đã gỡ khỏi cài đặt vẫn hiện (nhãn "Đã gỡ") để so sánh.

## Tắt Chat với AI

Trang **Cài đặt AI** có công tắc **Chat với AI**. Khi tắt, trình chỉnh sửa chỉ còn phần tạo banner tự động (không còn hai tab Tự động / Chat với AI và nút "Chỉnh chi tiết hơn bằng chat với AI"), và máy chủ từ chối mọi yêu cầu chat.

## Nén ảnh khi xuất

Menu **Xuất ảnh** có ô **Nén ảnh** (bật sẵn, trình duyệt nhớ lựa chọn). Khi bật, trình duyệt dựng banner thành PNG không mất dữ liệu rồi gửi lên máy chủ để mã hóa bằng thư viện `sharp`:

- **PNG**: giảm xuống tối đa 256 màu bằng libimagequant (cùng cách TinyPNG và pngquant làm), có khuếch tán màu nhẹ. Banner dạng phẳng nhẹ hơn khoảng 60–90% mà nhìn gần như không khác.
- **JPG**: mã hóa bằng mozjpeg (chất lượng 85), nhẹ hơn khoảng 1/3 so với JPG của trình duyệt mà nhìn như nhau.

Với banner phẳng, PNG nén thường nhẹ và nét hơn JPG; JPG có lợi hơn khi banner có hình nhiều chuyển màu (hình của OpenAI/Gemini). Nếu nén lỗi, ảnh do trình duyệt tạo vẫn được tải về.

## Chất lượng kết quả của AI

Trong trang **Cài đặt AI**:

- **Claude** có ô **Effort** (`low` → `max`, mặc định `medium`): Claude suy nghĩ kỹ đến đâu trước khi viết tiêu đề và vẽ hình. `high` trở lên thường cho bố cục và hình đẹp hơn nhưng chậm và tốn token hơn.
- **ChatGPT** và **Gemini** có ô **Chất lượng hình** (Tiêu chuẩn / Chất lượng cao, mặc định Tiêu chuẩn). Chất lượng cao gửi `quality: "high"` cho OpenAI và `thinking_level: "high"` cho Gemini; kích thước hình không đổi. Hình đẹp hơn nhưng chậm và tốn hơn (OpenAI tốn hơn vài lần mỗi hình).

## Hạn mức AI của mỗi người dùng

Mỗi người dùng (không tính quản trị viên) dùng AI tối đa **$30 mỗi tuần** theo chi phí ước tính của mọi lần gọi AI: tạo banner, vẽ hình bằng ChatGPT/Gemini, chat. Tuần bắt đầu lúc 0h thứ Hai (giờ Việt Nam). Hết hạn mức thì yêu cầu AI mới bị từ chối kèm thông báo; hạn mức tự làm mới vào tuần sau.

Trang **Người dùng** cho quản trị viên: đổi mức $/tuần (0 là không giới hạn), xem chi phí tuần này (thanh đỏ khi đã hết) và tổng chi phí của từng người, và nút **Đặt lại hạn mức tuần** để người đó dùng tiếp ngay (chi phí cũ vẫn tính trong tổng).
