// English versions of the messages the server sends to the browser.
// EN_EXACT: messages without variable parts, keyed by the Vietnamese text.
// EN_PATTERNS: messages with variable parts; a pattern matches the whole message and its groups fill the English.

/** Problems found in an SVG (server/src/svg.ts, server/src/ai/compose.ts); sent alone or after a prefix. */
const SVG_ERRORS: Record<string, string> = {
  'SVG lồng quá sâu': 'The SVG is nested too deeply',
  'SVG có quá nhiều phần tử': 'The SVG has too many elements',
  'SVG trống': 'The SVG is empty',
  'SVG quá lớn': 'The SVG is too large',
  'Không tìm thấy thẻ <svg>': 'No <svg> tag found',
  'SVG không hợp lệ': 'Invalid SVG',
  'SVG thiếu viewBox': 'The SVG has no viewBox',
  'Hình minh họa không có nội dung nhìn thấy được': 'The illustration has nothing visible',
};

/** Custom zod messages (shared/schema.ts and the routes); they reach the browser inside parse()'s "Dữ liệu không hợp lệ (…)". */
const ZOD_MESSAGES: Record<string, string> = {
  'Màu phải có dạng #rrggbb': 'Colors must be in #rrggbb format',
  'Ảnh phải là file đã tải lên hệ thống': 'Images must be files uploaded to the app',
  'Mã chỉ gồm chữ thường, số và dấu gạch ngang': 'Keys can only contain lowercase letters, numbers and hyphens',
  'Email không hợp lệ': 'Enter a valid email address',
  'Mật khẩu cần ít nhất 8 ký tự': 'Password must be at least 8 characters',
  'Mật khẩu mới cần ít nhất 8 ký tự': 'New password must be at least 8 characters',
  'Tên không được để trống': "Name can't be empty",
  'Tên style không được để trống': "Style name can't be empty",
  'API key quá ngắn': 'API key is too short',
  'Hãy nhập nội dung': 'Please enter a message',
};

export const EN_EXACT: Record<string, string> = {
  // server/src/http.ts
  'Không tìm thấy': 'Not found',
  'Bạn không có quyền thực hiện thao tác này': "You don't have permission to do this",

  // server/src/app.ts
  'Không tìm thấy font': 'Font not found',
  'Dữ liệu gửi lên quá lớn': 'The data sent is too large',
  'Dữ liệu gửi lên không hợp lệ': 'The data sent is invalid',
  'Lỗi máy chủ. Vui lòng thử lại.': 'Server error. Please try again.',

  // server/src/auth.ts, server/src/routes/auth.ts
  'Bạn cần đăng nhập': 'You need to sign in',
  'Yêu cầu bị từ chối (sai nguồn gốc)': 'Request rejected (wrong origin)',
  'Bạn đã thử đăng nhập quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại.': 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  'Email hoặc mật khẩu không đúng': 'Incorrect email or password',
  'Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên.': 'This account has been disabled. Please contact an admin.',
  'Mật khẩu hiện tại không đúng': 'Current password is incorrect',

  // server/src/routes/admin.ts
  'Không tìm thấy người dùng': 'User not found',
  'Email này đã được dùng cho một tài khoản khác': 'This email is already used by another account',
  'Bạn không thể tự khóa hoặc tự hạ quyền tài khoản của mình': "You can't disable your own account or remove your own admin role",
  'Cần giữ lại ít nhất một quản trị viên đang hoạt động': 'There must be at least one active admin',
  'Bạn không thể xóa tài khoản của chính mình': "You can't delete your own account",

  // server/src/routes/ai.ts
  'AI đang xử lý banner này. Vui lòng đợi xong rồi thử lại.': 'AI is already working on this banner. Please wait for it to finish, then try again.',

  // server/src/routes/banners.ts, server/src/store.ts
  'Style này đã được lưu trữ, không thể tạo banner mới': "This style is archived, so new banners can't be created with it",
  'Không tìm thấy mẫu': 'Variant not found',
  'Banner cần có ít nhất một mẫu': 'A banner needs at least one variant',
  'Chỉ bình chọn được mẫu do AI thiết kế': 'Only variants AI designed can be voted on',
  'Cần gửi một ảnh PNG': 'Send a PNG image',
  'Quản trị viên đã tắt tính năng Chat với AI': 'An administrator switched Chat with AI off',
  'Không nén được ảnh này': "This image couldn't be compressed",
  'Không tìm thấy style': 'Style not found',
  'Không tìm thấy banner': 'Banner not found',

  // server/src/routes/styles.ts
  'Kích thước bố cục mẫu phải trùng với kích thước banner của style': "The sample layout's size must match the style's banner size",
  'Không tìm thấy file của một banner mẫu': "Couldn't find the file of one of the sample banners",

  // server/src/files.ts, server/src/routes/files.ts
  'Thiếu nội dung file': 'The file content is missing',
  'Không tìm thấy file': 'File not found',
  'Mã file không hợp lệ': 'Invalid file ID',
  'File trống': 'The file is empty',
  'File quá lớn (tối đa 8 MB)': 'The file is too large (max 8 MB)',
  'Không đọc được ảnh': "Couldn't read the image",
  'Chỉ hỗ trợ ảnh PNG, JPEG, WebP hoặc SVG': 'Only PNG, JPEG, WebP or SVG images are supported',
  'Kích thước ảnh không hợp lệ': 'Invalid image size',

  // server/src/docs.ts
  'Hình minh họa không hợp lệ': 'Invalid illustration',

  // server/src/svg.ts (files.ts sends these on their own)
  ...SVG_ERRORS,

  // server/src/ai/client.ts
  'Tính năng AI chưa được cấu hình. Quản trị viên cần nhập API key của Anthropic trong mục "Cài đặt AI".':
    'AI features aren\'t set up yet. An admin needs to enter an Anthropic API key in "AI settings".',
  'Đã hủy yêu cầu.': 'Request canceled.',
  'API key của Anthropic không hợp lệ hoặc đã hết hạn. Quản trị viên cần kiểm tra API key trong mục "Cài đặt AI".':
    'The Anthropic API key is invalid or has expired. An admin needs to check the API key in "AI settings".',
  'Dịch vụ AI đang giới hạn tần suất gọi. Vui lòng thử lại sau ít phút.': 'The AI service is rate limiting requests. Please try again in a few minutes.',
  'Không kết nối được tới dịch vụ AI. Vui lòng thử lại.': "Couldn't connect to the AI service. Please try again.",
  'Dịch vụ AI đang quá tải hoặc gặp sự cố. Vui lòng thử lại sau ít phút.': 'The AI service is overloaded or having problems. Please try again in a few minutes.',
  'Đã xảy ra lỗi khi làm việc với AI. Vui lòng thử lại.': 'Something went wrong with the AI. Please try again.',

  // server/src/ai/images.ts
  'Dịch vụ tạo ảnh không trả lời kịp. Vui lòng thử lại.': "The image service didn't respond in time. Please try again.",
  'Không kết nối được tới dịch vụ tạo ảnh. Vui lòng thử lại.': "Couldn't connect to the image service. Please try again.",
  'Ảnh trả về không đọc được.': "The returned image couldn't be read.",
  'Ảnh trả về trống.': 'The returned image is empty.',

  // server/src/ai/generate.ts
  'Đang đọc bài viết…': 'Reading the article…',
  'Hãy nhập link bài viết hoặc dán nội dung bài viết.': 'Enter an article link or paste the article text.',
  'AI đang lên ý tưởng…': 'AI is coming up with ideas…',
  'AI suy nghĩ quá lâu nên câu trả lời bị cắt trước khi vẽ xong. Hãy giảm Effort của Claude trong Cài đặt AI (khuyên dùng high) rồi tạo lại.': "AI thought for so long that its answer was cut off before the drawing was done. Lower Claude's Effort in AI settings (high is recommended) and try again.",
  'Bản vẽ chưa đạt, AI đang vẽ lại…': "The drawing wasn't good enough, AI is redrawing it…",
  'AI đang vẽ hình minh họa…': 'AI is drawing the illustration…',
  'AI từ chối tạo banner cho nội dung này. Hãy thử với một bài viết khác.': 'AI declined to create a banner for this content. Try a different article.',
  'Câu trả lời không đúng định dạng JSON yêu cầu': "The answer wasn't in the required JSON format",
  'Không tìm thấy mẫu hiện tại của banner.': "Couldn't find the banner's current variant.",
  'AI đang vẽ thêm mẫu…': 'AI is drawing more variants…',

  // server/src/ai/chat.ts
  'AI đang xem banner…': 'AI is looking at the banner…',
  'AI từ chối yêu cầu này. Bạn hãy thử diễn đạt theo cách khác.': 'AI declined this request. Try phrasing it differently.',
  'Câu trả lời của AI quá dài nên bị cắt giữa chừng. Hãy thử yêu cầu ngắn gọn hơn.': "AI's reply was too long and got cut off. Try a shorter request.",
  'AI đang kiểm tra kết quả…': 'AI is checking the result…',
  'Không tìm thấy hình đính kèm. Hãy tải hình lên lại.': "Couldn't find the attached image. Please upload it again.",

  // server/src/ai/tools.ts (status while a tool runs)
  'Đang đổi màu…': 'Changing colors…',
  'Đang chỉnh sửa…': 'Editing…',
  'Đang vẽ hình minh họa…': 'Drawing the illustration…',
  'Đang thêm văn bản…': 'Adding text…',
  'Đang thêm hình…': 'Adding an image…',
  'Đang tìm logo…': 'Looking up a logo…',
  'Hãy tải file logo lên trước': 'Upload the logo file first',
  'Đang thêm hình khối…': 'Adding a shape…',
  'Đang xóa phần tử…': 'Removing the element…',

  // server/src/ai/article.ts
  'Hãy nhập link bài viết': 'Enter an article link',
  'Link bài viết không hợp lệ': 'Invalid article link',
  'Chỉ hỗ trợ link http hoặc https': 'Only http and https links are supported',
  'Link không được chứa tên đăng nhập hoặc mật khẩu': "Links can't contain a username or password",
  'Không thể đọc link nội bộ': "Internal links can't be read",
  'Không tìm thấy trang web này': "Couldn't find this website",
  'Không đọc được nội dung bài viết từ link này. Bạn có thể dán nội dung bài viết vào ô bên dưới.':
    "Couldn't read the article from this link. You can paste the article text in the box below.",
  'Trang web chuyển hướng không hợp lệ': 'The website sent an invalid redirect',
  'Không tìm thấy bài viết ở link này (lỗi 404)': 'No article found at this link (error 404)',
  'Link này không phải là một trang bài viết': "This link isn't an article page",
  'Trang web chuyển hướng quá nhiều lần': 'The website redirected too many times',
  'Trang web phản hồi quá chậm. Bạn có thể dán nội dung bài viết vào ô bên dưới.': 'The website is responding too slowly. You can paste the article text in the box below.',
  'Không tải được bài viết từ link này. Bạn có thể dán nội dung bài viết vào ô bên dưới.':
    "Couldn't load the article from this link. You can paste the article text in the box below.",

  // Custom zod messages on their own (parse() wraps them; see the patterns below)
  ...ZOD_MESSAGES,
};

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Literal text inside a replacement string ("$" would start a group reference). */
const literal = (s: string) => s.replace(/\$/g, '$$$$');

/** parse() in server/src/http.ts: `Dữ liệu không hợp lệ (${path}: ${message})`, the path being optional. */
const INVALID_DATA = '^Dữ liệu không hợp lệ \\(((?:.*?: )?)';

export const EN_PATTERNS: Array<[RegExp, string | ((translate: (message: string) => string, ...groups: string[]) => string)]> = [
  [/^Bạn đã dùng hết hạn mức AI của tuần này \((\$[\d.]+) \/ (\$[\d.]+)\)\. Hạn mức mới bắt đầu lúc 0h thứ Hai, hoặc nhờ quản trị viên đặt lại\.$/, "You've used up this week's AI allowance ($1 / $2). It starts again on Monday at 0:00 (Vietnam time), or an administrator can reset it."],
  // The reason is itself a message: it is translated too.
  [/^AI trả về hình minh họa không dùng được \((.+)\)\. Hãy bấm tạo lại\.$/s, (tr, reason) => `AI returned an illustration that can't be used (${tr(reason)}). Please generate again.`],
  [/^Dữ liệu không hợp lệ: (.*)$/s, (_tr, detail) => `Invalid data: ${detail}`],
  [/^Thư viện đã có logo cho "(.*)"$/, 'The library already has a logo for "$1"'],
  // -- parse() validation messages, custom zod message first, then any other (zod's own messages are English)
  ...Object.entries(ZOD_MESSAGES).map(([vi, en]): [RegExp, string] => [new RegExp(`${INVALID_DATA}${escapeRegExp(vi)}\\)$`), `Invalid data ($1${literal(en)})`]),
  [/^Dữ liệu không hợp lệ \(((?:.*?: )?)Trùng id phần tử: (.*)\)$/, 'Invalid data ($1Duplicate element ID: $2)'],
  [/^Dữ liệu không hợp lệ \(((?:.*?: )?)Đính kèm tối đa (\d+) hình\)$/, 'Invalid data ($1You can attach up to $2 images)'],
  [/^Dữ liệu không hợp lệ \((.*)\)$/, 'Invalid data ($1)'],
  [/^Trùng id phần tử: (.*)$/, 'Duplicate element ID: $1'],

  // -- server/src/docs.ts: an SVG problem after a prefix
  ...Object.entries(SVG_ERRORS).map(([vi, en]): [RegExp, string] => [new RegExp(`^Hình minh họa không hợp lệ: ${escapeRegExp(vi)}$`), `Invalid illustration: ${literal(en)}`]),
  [/^Hình minh họa không hợp lệ: Không vẽ được SVG: (.*)$/, "Invalid illustration: Couldn't draw the SVG: $1"],
  [/^Hình minh họa không hợp lệ: (.*)$/, 'Invalid illustration: $1'],
  // server/src/svg.ts
  [/^Không vẽ được SVG: (.*)$/, "Couldn't draw the SVG: $1"],

  // -- server/src/routes/ai.ts
  [/^Bạn đã dùng hết (\d+) lượt AI trong một giờ\. Vui lòng thử lại sau\.$/, "You've used all $1 AI requests for this hour. Please try again later."],

  // -- server/src/settings.ts overBudget()
  [
    /^(.+?) đã dùng hết hạn mức \$([^ ]+) của tháng này\. Quản trị viên có thể nâng hạn mức trong mục "Cài đặt AI"\.$/,
    '$1 has used up its monthly limit of $$$2. An admin can raise the limit in "AI settings".',
  ],

  // -- server/src/routes/styles.ts
  [/^Font "(.*)" không có trong hệ thống$/, 'Font "$1" isn\'t available'],
  [/^Trùng mã logo\/asset: (.*)$/, 'Duplicate logo/asset key: $1'],
  [/^Không tìm thấy file của asset "(.*)"$/, 'Couldn\'t find the file of asset "$1"'],
  [/^Không tìm thấy ảnh của phần tử "(.*)"$/, 'Couldn\'t find the image of element "$1"'],
  [
    /^Style này đang được dùng cho 1 banner nên không thể xóa\. Bạn có thể lưu trữ \(ẩn\) style thay vì xóa\.$/,
    "This style is used by 1 banner, so it can't be deleted. You can archive (hide) the style instead.",
  ],
  [
    /^Style này đang được dùng cho (\d+) banner nên không thể xóa\. Bạn có thể lưu trữ \(ẩn\) style thay vì xóa\.$/,
    "This style is used by $1 banners, so it can't be deleted. You can archive (hide) the style instead.",
  ],

  // -- server/src/ai/article.ts
  [
    /^Trang web từ chối truy cập \(mã (\d+)\)\. Bạn có thể dán nội dung bài viết vào ô bên dưới\.$/,
    'The website refused access (code $1). You can paste the article text in the box below.',
  ],
  [/^Trang web trả về lỗi (\d+)$/, 'The website returned error $1'],

  // -- server/src/ai/client.ts describeAiError()
  [/^Tài khoản API không có quyền dùng model "(.*)"\.$/, 'This API account doesn\'t have access to the model "$1".'],
  [
    /^Không tìm thấy model "(.*)"\. Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI"\.$/,
    'Model "$1" not found. An admin needs to check the model name in "AI settings".',
  ],
  [/^Dịch vụ AI không chấp nhận yêu cầu này \((.*)\)\.$/, "The AI service didn't accept this request ($1)."],

  // -- API keys: server/src/ai/artworks.ts, server/src/routes/admin.ts, server/src/ai/images.ts testImageKey()
  [/^Chưa có API key của (.+?)\. Quản trị viên nhập API key trong mục "Cài đặt AI"\.$/, 'There\'s no API key for $1 yet. An admin can enter one in "AI settings".'],
  [/^Chưa có API key của (.+)\.$/, "There's no API key for $1 yet."],
  [/^Chưa xác nhận được API key của (.+?); không kết nối được hoặc dịch vụ đang lỗi\.$/, "Couldn't confirm the API key for $1: the connection failed or the service is having problems."],
  [/^API key của (.+?) hoạt động\.$/, 'The API key for $1 works.'],
  [/^(.+?) không chấp nhận API key này \(mã (.+)\)\.$/, "$1 didn't accept this API key (code $2)."],
  [/^(.+?) trả về lỗi (\d+); chưa xác nhận được API key\.$/, "$1 returned error $2, so the API key couldn't be confirmed."],
  [/^Không kết nối được tới (.+)\.$/, "Couldn't connect to $1."],

  // -- server/src/ai/images.ts failure() and image results
  [/^(.+?) từ chối tạo ảnh cho nội dung này\.$/, '$1 declined to create an image for this content.'],
  [/^API key của (.+?) không hợp lệ\. Quản trị viên cần kiểm tra trong mục "Cài đặt AI"\.$/, 'The API key for $1 is invalid. An admin needs to check it in "AI settings".'],
  [/^Tài khoản (.+?) chưa được phép dùng model "(.*?)" \((.*)\)\.$/, 'The $1 account isn\'t allowed to use the model "$2" yet ($3).'],
  [
    /^(.+?) không có model "(.*)"\. Quản trị viên cần kiểm tra tên model trong mục "Cài đặt AI"\.$/,
    '$1 has no model "$2". An admin needs to check the model name in "AI settings".',
  ],
  [
    /^Gói miễn phí của (.+?) không cho dùng model "(.*?)" để tạo ảnh\. Quản trị viên cần bật thanh toán \(billing\) cho tài khoản, hoặc bỏ chọn (.+?) khi tạo banner\.$/,
    '$1\'s free tier doesn\'t allow the model "$2" for images. An admin needs to turn on billing for the account, or deselect $3 when creating banners.',
  ],
  [/^(.+?) đang giới hạn tần suất hoặc tài khoản đã hết hạn mức \((.*)\)\.$/, '$1 is rate limiting requests, or the account has run out of quota ($2).'],
  [/^(.+?) không chấp nhận yêu cầu này \((.*)\)\.$/, "$1 didn't accept this request ($2)."],
  [/^(.+?) đang gặp sự cố \(mã (\d+)\)\. Vui lòng thử lại sau\.$/, '$1 is having problems (code $2). Please try again later.'],
  [/^(.+?) không trả về ảnh nào; có thể nội dung đã bị bộ lọc an toàn chặn\.$/, "$1 didn't return an image; its safety filter may have blocked the content."],
  [/^(.+?) không trả về ảnh nào\.$/, "$1 didn't return an image."],
  [/^(.+?) không tạo được ảnh \((.*)\)\.$/, "$1 couldn't create the image ($2)."],
];
