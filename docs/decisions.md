# Nhịp Bút: các quyết định kỹ thuật

Viết để kể khi phỏng vấn. Mỗi mục gồm: **bối cảnh → quyết định → vì sao → đánh đổi**,
kèm con số đo thật nếu có. Chỉ ghi những gì đã có trong repo và đã chạy. Việc còn đang
lên kế hoạch được đánh dấu rõ ở cuối.

Phần đăng nhập, rate limit và mô hình dữ liệu kiểu git (fork, branch) nằm ở
[system-design.md](system-design.md). File này nối tiếp từ đó.

**Sản phẩm, một câu:** nền tảng truyện tiếng Việt, nơi người đọc nghe truyện bằng giọng
đọc AI, "rẽ nhánh" (fork) một truyện từ chương bất kỳ để viết hướng khác, viết chung
theo thời gian thực, và nhờ AI gợi ý hướng đi.

**Stack:** NestJS, Prisma, Postgres (pgvector), Redis, BullMQ; Next.js App Router;
Hocuspocus/Yjs cho viết chung; Gemini cho AI; Edge TTS cho giọng đọc; Supabase cho
Postgres; Cloudflare R2 cho file.

**Cách làm:** mình tự thiết kế và quyết định; phần lớn code viết cùng trợ lý AI
(Claude Code, Codex) chạy song song trong cùng repo. Khi được hỏi thì nói thẳng điều
này, và nói về cách điều phối hai agent (mục 12).

---

## 1. Giọng đọc: Gemini TTS → Edge TTS

**Bối cảnh:** mỗi chương phải có giọng đọc. Gemini TTS tính tiền theo ký tự, mà
catalogue có khoảng 3.700 chương, 2,4 triệu ký tự trở lên.

**Quyết định:** chuyển sang Edge TTS (giọng đọc của Microsoft Edge, hai giọng Hoài My và
Nam Minh), gọi qua package Python `edge-tts`. Gemini và Piper vẫn giữ làm driver phụ.

**Vì sao:** không tốn tiền, giọng tiếng Việt tự nhiên.

**Đánh đổi, nói thẳng:**
- Đây là dịch vụ **không chính thức**. Microsoft có thể chặn bất cứ lúc nào.
- Vì vậy mọi giọng đọc đi qua một interface `TtsDriver`, và `MultiTtsDriver` chọn
  driver theo id giọng. Đổi sang Azure Speech (bản trả phí, cùng giọng) chỉ là
  thêm một driver, không đụng phần còn lại.
- "Đã cài trên máy" không có nghĩa là miễn phí vĩnh viễn: package chỉ là client gọi
  server của Microsoft.

**Chi tiết kỹ thuật đáng kể:**
- Chia văn bản theo đoạn rồi theo câu, gom thành khúc khoảng 700 ký tự, chạy song song
  4 khúc, mỗi khúc thử lại tối đa 3 lần, rồi ghép đúng thứ tự.
  **Một chương 3.823 ký tự: 136 giây xuống 50 giây.**
- File audio được đặt tên theo hash của (nội dung, giọng, phiên bản driver)
  (content-addressed). Hai chương giống hệt chữ dùng chung một file. Đổi driver thì ra
  tên file mới, không ghi đè file đang được phát.
- Máy dev có phần mềm diệt virus chặn và ký lại kết nối HTTPS (TLS interception). Cách
  xử lý: Node chạy với `--use-system-ca`, Python dùng `truststore` để tin kho chứng chỉ
  của Windows. **Không tắt** tính năng bảo mật của máy.

## 2. Hàng đợi tạo giọng đọc, và một lần nó tự chạy ngoài ý muốn

**Thiết kế:** tạo audio chạy qua hàng đợi BullMQ, nên request trả về ngay. Mỗi việc có
một dòng `render_jobs` trong database để theo dõi lâu dài. Một sweeper định kỳ đối chiếu
dòng đó với hàng đợi:
- Việc bị mất trước khi vào hàng đợi thì xếp lại.
- Việc đang chạy mà worker chết thì đánh dấu thất bại, **không** tự chạy lại, vì có thể
  đã bị tính tiền ở nhà cung cấp.

Khi nhà cung cấp giọng đọc báo vượt giới hạn tốc độ, cả worker tạm dừng trong khoảng
thời gian họ yêu cầu, thay vì tiêu hết lượt thử lại của từng việc.

**Sự cố:** một script tạo audio cho toàn bộ catalogue bị chạy trên laptop, xếp
**3.009 việc trong 2 phút**, và đã ghi ra 441 MB.

**Cách xử lý:**
- Tạm dừng hàng đợi (`queue.pause()`). Đây là thao tác có sẵn, đảo ngược được, giữ
  nguyên dữ liệu.
- **Không** xoá việc, **không** tắt tiến trình của agent khác.
- 441 MB đã tạo không bỏ đi mà chuyển lên R2 (mục 5).

**Bài học:** những việc tốn tài nguyên hàng loạt phải bật bằng cấu hình
(`PRERENDER_ON_PUBLISH`, `PRERENDER_CHAPTERS`), mặc định tắt trên máy dev.

## 3. Lưu file: interface, chọn R2, và chặn chi phí 9 GB

**Thiết kế:** một interface `StorageDriver` duy nhất. Không có cấu hình R2 thì ghi ra ổ
đĩa, có thì ghi lên R2, và việc chọn dựa trên **biến nào thật sự có mặt** chứ không dựa
vào `NODE_ENV`. Clone repo về là chạy được ngay không cần tài khoản cloud.

**Vì sao R2:** app audio gần như toàn là băng thông tải xuống (egress). R2 không tính tiền
egress. S3 hay Google Cloud tính khoảng 0,12 USD/GB, tức hơn 100 USD/tháng chỉ riêng
băng thông nếu có 1.000 người nghe mỗi ngày.

**Vấn đề:** R2 **không có giới hạn chi tiêu**. Vượt 10 GB free là tự trừ tiền thẻ.

**Quyết định: tự chặn ở 9 GB trong code.**
- Đo dung lượng bằng cách **liệt kê thật bucket** (tối đa nửa tiếng một lần), cộng thêm
  những gì vừa tự ghi giữa hai lần đo. Không tin con số trong database, vì có nhiều
  tiến trình cùng ghi.
- **Fail-closed:** không đo được thì coi như đầy. Thà dừng một phút còn hơn ghi mù rồi
  nhận hoá đơn.
- Kiểm tra **trước khi tạo giọng đọc**, để kho đầy thì không tốn công tạo rồi mới bỏ.
  Lỗi "đầy" được đánh dấu là không thử lại (`UnrecoverableError`).
- 5 unit test với một R2 giả lập: phân trang, tự đếm giữa hai lần đo, fail-closed.

## 4. Chuyển database lên Supabase

**Quyết định:**
- Dùng **Session pooler** chứ không kết nối trực tiếp: gói free chỉ cho kết nối trực tiếp
  qua IPv6, đa số mạng nhà và máy ảo không vào được.
- Đặt `connection_limit=5`, vì pooler free chỉ cho khoảng 15 kết nối, còn Prisma mặc định
  mở theo số nhân CPU.
- **Tắt Data API của Supabase.** Nếu để bật, bảng `users` (có email) và `sessions` có thể
  bị đọc bằng khoá công khai, vì bảng không có RLS. App nói chuyện thẳng với Postgres
  nên không cần Data API.

**Script chép dữ liệu (`copy-db-to-supabase.sh`):**
- Từ chối chạy nếu Supabase đã có bảng: chỉ chép vào project trống, không bao giờ ghi đè
  hay trộn.
- Chép trong **một transaction**: lỗi giữa chừng thì Supabase vẫn trống.
- Xong thì so số dòng **từng bảng**.
- Thử trước trên một database tạm trong máy, rồi mới chạy thật.

**Sự cố hay để kể:**
- Lần đầu, lệnh `COPY` qua pooler đứng 10 phút ở một bảng 6 MB, rồi mất kết nối.
- Mình đo riêng tốc độ mạng: gửi 0,9 MB mất khoảng 2 giây, vậy mạng không phải nguyên nhân.
- Kết luận: `COPY` không đi trơn qua pooler. Đổi sang `INSERT` gộp 50 dòng một câu:
  **toàn bộ database chép xong trong 3 phút, 18/18 bảng khớp số dòng.**
- Quy trình: đo, loại trừ từng giả thuyết, rồi mới sửa. Không đoán.

**Đánh đổi:** database nên ở gần **server API**, không phải gần người dùng, vì mỗi trang
web hỏi database hàng chục lần. Chọn Singapore vì server sẽ đặt ở châu Á cho người
Việt. Chạy thử từ laptop ở Mỹ thì chậm, và đó là bình thường.

## 5. Chuyển file audio lên R2

Script `move-media-to-r2`:
- Upload từng file, **chỉ đổi đường dẫn trong database sau khi upload thành công**.
  Dừng giữa chừng rồi chạy lại vẫn an toàn (idempotent).
- Có chế độ `--dry-run` chỉ đếm, chạy trước khi chạy thật.
- Kết quả: **152 file, 455 MB, không thiếu file nào**.
- Kiểm tra sau khi chuyển: file có header cache 1 năm, và hỗ trợ tải từng đoạn (HTTP 206)
  nên người nghe tua được.

## 6. Chi phí AI: tính trước khi chọn, và cache dùng chung

**Tính toán, để trả lời câu "sao không tự chạy model":**
- Gemini Flash-Lite: khoảng 0,0007 USD cho mỗi lần gợi ý plot (khoảng 4.000 token vào,
  800 token ra).
- Trường hợp xấu nhất (1.000 người dùng × 3 lượt mỗi ngày): khoảng 2 USD/ngày.
- Tự chạy model trên GPU thuê: 300–1.500 USD/tháng kể cả khi không ai dùng, mà văn tiếng
  Việt lại kém hơn. Server chỉ có CPU thì một lần gợi ý mất 2–4 phút.
- **Kết luận:** dùng API, trả theo lượt dùng, cho tới khi lượng gọi rất lớn.

**Gói free của Gemini (theo báo cáo gần nhất, khoảng 500 lượt/ngày cho Flash-Lite) là
nút thắt thật.** Vì vậy làm:

**a) Cache gợi ý dùng chung giữa mọi người dùng.**
- Key là **hash của chính xác đầu vào gửi cho model** (model, ngôn ngữ, số lựa chọn, văn
  bản truyện).
- Nhiều người đọc cùng một chương thì chỉ gọi AI một lần.
- **An toàn với paywall:** người chưa mở khoá chương trả phí đọc ra văn bản khác, nên ra
  key khác. Không ai nhận được gợi ý dựa trên đoạn họ chưa được đọc.
- Trúng cache thì không trừ lượt của người dùng. Có nút "ý khác" để hỏi lại (trừ 1 lượt).
- Đo được: **lần đầu 14 giây, lần sau 0,2 giây.**

**b) Hoàn lượt khi nhà cung cấp lỗi.** Phát hiện trong lúc test: Gemini trả 429 mà người
dùng vẫn bị trừ lượt. Giờ `consume()` trả về đã trừ lượt nào (free hay credit), lỗi thì
`refund()` đúng lượt đó. Với AI viết dạng stream, chỉ hoàn nếu lỗi **trước chữ đầu tiên**.

## 7. RAG: đánh giá thẳng rằng hiện chưa cần

**Đã build:** chia chương thành đoạn, tạo embedding bằng Gemini, lưu vào pgvector. Khi
"AI viết tiếp", tìm 3 đoạn cũ liên quan và 3 ghi chú kỹ thuật viết theo thể loại.

**Đánh giá sau đó:**
- Code đã gửi **nguyên truyện** cho model (Gemini đọc được tới cả triệu token), nên đoạn
  RAG tìm ra là thứ model vốn đã đọc.
- Ghi chú kỹ thuật chỉ có 20 cái, lọc theo thể loại là đủ.
- Phần tự lập chỉ mục khi khởi động tiêu hết lượt Gemini free (lỗi 429) khi có hàng nghìn
  chương mới seed.

**Khi nào RAG có giá trị:** khi truyện quá dài để gửi nguyên bản. Lúc đó gửi "tóm tắt +
vài chương gần nhất + đoạn liên quan" sẽ rẻ hơn nhiều.

Câu nên nói: biết lúc nào một kỹ thuật **chưa** đáng dùng cũng quan trọng như biết build nó.

**Đã quyết (16/11):** tắt bằng `RAG_INDEX_ON_COMMIT=false` và `RAG_BACKFILL_ON_BOOT=false`.
Code giữ nguyên. Ngay sau khi tắt, log hết hẳn lỗi 429 từ Gemini.

## 7b. Bỏ RAG cũ, xây tìm truyện bằng AI

**Đã gỡ:** cắt và lập chỉ mục từng chương, các endpoint `/rag/*`, bước tìm đoạn cũ khi
"AI viết tiếp". Ghi chú kỹ thuật viết giờ lấy thẳng theo thể loại (vài ghi chú mỗi thể
loại thì tra là đủ, không cần embedding). Bảng `rag_chunks` vẫn để đó, chưa xoá.

**Tìm bằng AI** (ô "Tìm bằng AI" ở trang Khám phá):
- Mỗi truyện có một **thẻ mô tả** do Flash-Lite viết từ phần đầu, giữa và cuối truyện:
  tóm tắt, motif ("chồng ngoại tình", "tiểu tam mang thai"), cảm xúc chọn từ **danh sách
  cố định** (để "buồn" ở câu hỏi và "buồn" trên thẻ là cùng một chuỗi), kiểu kết
  HE/SE/OE. Thẻ được embed bằng pgvector và đánh chỉ mục full-text không dấu.
- Khi tìm: LLM tách câu hỏi thành bộ lọc → tìm kết hợp vector + full-text, gộp bằng
  **RRF** → cộng điểm theo thể loại, cảm xúc, kiểu kết, đánh giá (Bayes) và độ hot →
  LLM chấm mức hợp và viết **một câu "vì sao hợp"**; truyện "không hợp" bị ẩn.
- Nói thêm để lọc: "kết có hậu thôi" gộp với câu trước thành một yêu cầu.
- Đo được: lần đầu 6-10 giây (hiểu câu hỏi ~2s, tìm ~1-3s từ Mỹ sang database
  Singapore, giải thích ~2-4s); câu đã hỏi lấy từ cache 0,02 giây.

**Chuyện thật khi làm, đáng kể:**
- `gemini-2.5-flash-lite` trả 404: Google đã đóng model này với tài khoản mới. Bộ tạo
  thẻ vẫn đếm các lần lỗi vào hạn mức. Sửa: lỗi cấu hình (400/404) **dừng ngay**, chỉ
  tính hạn mức cho lần gọi thật sự tới được model.
- Embedding-001 hết hạn mức (do RAG cũ tiêu hôm đó) nên 10 thẻ đã viết bị bỏ. Sửa:
  **lưu thẻ trước, embed sau**; thiếu vector thì lần sau bù. Chuyển sang
  `gemini-embedding-2` (hạn mức riêng, vẫn 768 chiều).
- Model trả tiếng Việt dạng mã thoát unicode, câu trả lời dài gấp nhiều lần và bị **cắt
  cụt giữa JSON**. Sửa: đánh số 1-8 thay UUID, nới giới hạn token.
- Flash-Lite mới hay báo 503 quá tải. Tạo thẻ chạy nền thì chờ lâu (4s, 12s); người
  đang chờ kết quả thì thử lại 1 lần rồi chuyển **model dự phòng**. Kết quả dự phòng
  không lưu cache.

**Chi phí:** gói free. Thẻ tạo 300/ngày trong nền, cả thư viện ~4 ngày. Mỗi lần tìm
mới ~2 lần gọi Flash-Lite + 1 embedding; mỗi người 20 lần/ngày, câu lặp lại miễn phí.

## 7c. Sắp xếp và hai cách tìm trong Khám phá

**Lần đầu làm quá tay.** Mình xây một trang Xếp hạng riêng: "Hay nhất" theo trung bình Bayes,
"Đang hot" theo lượt đọc 7 ngày lưu trong Redis sorted set. Chủ dự án xem và nói không cần
trang riêng: chỉ cần **bộ lọc sắp xếp** trong Khám phá. Đã gỡ trang và API đó. Bài học kể
được khi phỏng vấn: hỏi rõ phạm vi trước khi xây, đừng tự mở rộng tính năng.

**Bản hiện tại:** trong Khám phá có ba kiểu sắp xếp: *Phổ biến nhất* (lượt đọc),
*Mới nhất* (ngày đăng), *Được thích nhất* (đúng điểm sao đang hiện trên thẻ, hoà điểm thì
truyện nhiều lượt chấm hơn đứng trước). Sắp trên dữ liệu đã tải về trình duyệt, nên đổi kiểu
là tức thì, không gọi API. Đi chung với lọc thể loại sẵn có.

**Hai cách tìm:** nút chuyển giữa *Tìm theo tên & bộ lọc* (tức thì, không tốn gì) và
*Tìm bằng AI* (tả bằng lời, tốn lượt gọi model, có hạn mức mỗi ngày). Tách ra để người chỉ
muốn gõ tên truyện không phải đợi AI.

**Thể loại bị tách đôi theo chữ hoa/thường.** Tag là chữ tự do nên có cả "Gia đình" (60)
và "gia đình" (11). Giờ gom không phân biệt hoa thường và hiện cách viết phổ biến hơn.

**Bỏ trang Tham khảo.** Trang liệt kê các web truyện audio khác cùng ghi chú kỹ thuật viết.
Chủ dự án thấy không cần thiết nên đã gỡ trang, link trên menu và API `/references`. Ô lớn
trên trang chủ trước giới thiệu tủ tham khảo, giờ giới thiệu **Tìm bằng AI** (link
`/kham-pha?tim=ai` mở thẳng chế độ AI). Ghi chú kỹ thuật viết vẫn ở trong database, vì "AI
viết tiếp" còn đọc chúng theo thể loại.

**Admin chấm được mọi truyện.** Luật "không tự chấm truyện của mình" và "đọc rồi mới chấm"
không áp cho admin, vì 1.111 truyện mẫu đứng tên tài khoản admin.

**Phần chấm điểm của tìm kiếm AI** (RRF và các mức cộng) được tách thành hàm thuần để unit
test. Một test từng thất bại và chỉ ra: khi khớp cả thể loại, cảm xúc và kiểu kết, truyện hạng
10 của một danh sách có thể vượt truyện cả hai danh sách đều xếp đầu. Giữ nguyên, vì người đọc
đã hỏi đúng cả ba điều đó.

**Lỗi làm sập API khi tạo audio:** tiến trình con (Python/ffmpeg) thoát trước khi đọc hết
dữ liệu, pipe báo lỗi EOF mà không ai bắt, nên cả API chết. Thêm bộ bắt lỗi cho stdin; việc
báo lỗi đã có ở handler `close`.

Bảng `rag_chunks` cũ đã xoá bằng migration.

## 7d. Đăng nhập bằng email, và popup thay cho tường chặn

**Popup ở mọi chỗ cần tài khoản.** Trước đây người chưa đăng nhập thấy dòng "Đăng nhập để
chấm sao", bấm vào thì bị đưa sang Google rồi quay về trang chủ. Giờ mọi hành động cần tài
khoản (chấm sao, rẽ nhánh, nút Đăng nhập) đều gọi chung một hàm `signIn(lý do)`, và hàm
đó mở popup ngay tại trang. Vì mọi chỗ đã đi qua một hàm duy nhất, đổi hành vi chỉ cần sửa
một nơi. Sao bấm lúc chưa đăng nhập được nhớ lại và tự chấm sau khi đăng nhập xong.

**Email + mật khẩu bên cạnh Google.**
- Mật khẩu băm bằng argon2id, không bao giờ lưu hay trả về bản gốc.
- Đăng nhập sai luôn trả cùng một câu, dù email không tồn tại, tài khoản chỉ dùng Google hay
  sai mật khẩu, và vẫn chạy băm cả khi không có tài khoản, để thời gian phản hồi không lộ
  email nào đã đăng ký.
- Giới hạn sai: 10 lần mỗi tài khoản và 30 lần mỗi IP trong 15 phút. Dùng bộ đếm riêng, vì
  dùng chung với bộ chặn refresh token thì 5 lần gõ sai sẽ làm cả mạng đó bị đăng xuất.

**Lỗ hổng đã chặn trước: chiếm tài khoản bằng email chưa xác minh.** Chưa có dịch vụ gửi
mail nên email đăng ký chưa được xác minh. Kẻ xấu có thể đăng ký trước bằng email của người
khác với mật khẩu họ biết, chờ chủ thật đăng nhập Google và được nối vào tài khoản đó. Cách
chặn: khi Google nối vào tài khoản có sẵn, mật khẩu chưa xác minh bị xoá, vì Google vừa
chứng minh ai là chủ email. Có unit test cho đúng tình huống này.

**Xác minh email và quên mật khẩu (Resend).**
- Gửi mail bằng một lệnh `fetch` tới API của Resend, không thêm SDK. Không có key thì mail
  được ghi vào log, nên trên laptop vẫn bấm thử được toàn bộ luồng.
- Link chứa token ngẫu nhiên 256-bit; chỉ lưu **SHA-256** của token trong Redis kèm thời hạn
  (xác minh 24 giờ, đặt lại mật khẩu 1 giờ). Lộ dữ liệu Redis cũng không mở được tài khoản nào.
  Token chỉ dùng một lần (`GETDEL`), và xin link mới thì link cũ hết hiệu lực.
- "Quên mật khẩu" luôn trả cùng một câu, nên không ai dò được email nào có tài khoản. Mỗi
  email nhận tối đa 3 mail mỗi loại mỗi giờ, để form không bị dùng để spam người khác.
- Đặt lại mật khẩu thì **đăng xuất mọi thiết bị**: nếu có người biết mật khẩu cũ (có thể là
  lý do phải đổi), họ cũng mất phiên. Mở được link nghĩa là đã chứng minh hộp thư, nên tài
  khoản được tính là đã xác minh.
- Trang nhận link đọc token rồi xoá nó khỏi thanh địa chỉ, để link đã dùng không nằm lại
  trong lịch sử trình duyệt.
- Luật nối Google được tinh chỉnh: tài khoản **đã xác minh** giữ mật khẩu khi nối Google;
  chỉ mật khẩu đặt khi email chưa được chứng minh mới bị xoá.
- Chưa xác minh vẫn dùng được mọi thứ; chỉ có một dòng nhắc dưới thanh menu kèm nút gửi lại.

## 7e. Đợt cải thiện lớn: tốc độ, nghe tiếp, theo dõi, bình luận

**Lỗi hiệu năng lớn nhất: danh sách truyện mất 10–15 giây.** Trang chủ và Khám phá đều tải
toàn bộ 1.111 truyện. Mỗi lần là ba truy vấn tới database ở Singapore trong khi máy chủ ở
Mỹ, và kết quả nặng 1,75 MB. Cách sửa: dựng danh sách một lần, lưu sẵn dạng JSON trong
Redis, trả về ngay rồi làm mới ngầm khi có thay đổi (đăng truyện, thêm chương, chấm sao).
Kỹ thuật này gọi là *stale-while-revalidate*. Còn **0,06 giây**. Có xử lý trường hợp một thay
đổi xảy ra đúng lúc đang dựng lại: đếm "thế hệ", nếu trong lúc dựng có thay đổi thì dựng tiếp.

**Lượt xem bị đếm trùng.** Mỗi chương mở ra đều cộng một lượt, nên đọc hết truyện 20 chương
là 20 lượt, và tải lại trang liên tục là đẩy được truyện lên "Phổ biến nhất". Giờ mỗi người
đọc (tài khoản, hoặc IP nếu chưa đăng nhập) chỉ được tính một lần mỗi 30 phút.

**Thời lượng audio hiển thị sai.** Mục lục chia thời lượng cho 1,5 (tốc độ mặc định cũ của
giọng Gemini), nên số phút hiện ra thấp hơn thật khoảng một phần ba. Giờ tính theo đúng tốc
độ người nghe đang chọn.

**Nghe tiếp chỗ đang dở.** Vị trí (chương và giây) được lưu trên máy trước, nên chạy được
cả khi chưa đăng nhập hay mất mạng. Khi đã đăng nhập thì đồng bộ lên máy chủ: gộp theo nguyên
tắc *mới nhất thắng*, quyết định ngay trong câu lệnh SQL để hai thiết bị ghi cùng lúc không
đè nhau. Thời gian lấy theo đồng hồ của thiết bị nhưng không được vượt quá giờ máy chủ: một
điện thoại đặt sai giờ sang năm sau không thể chiếm vị trí mãi mãi.

**Theo dõi truyện không cần gửi thông báo cho từng người.** "Có chương mới" là phép so sánh
số chương hiện có với số chương người theo dõi đã xem, làm lúc họ mở chuông. Đăng một chương
mới không ghi gì cho từng người theo dõi, nên truyện có 100.000 người theo dõi tốn chi phí
như truyện không ai theo dõi. Cách kia (tạo một dòng thông báo cho mỗi người mỗi chương)
gây bão ghi đúng vào những truyện đang ăn khách.

**Bình luận gắn vào chính dòng chương**, không phải "truyện X, chương số 5". Chương 5 của
một nhánh rẽ là nội dung khác chương 5 bản gốc, còn các chương nhánh thừa hưởng từ bản gốc
là cùng một dòng dữ liệu, nên bình luận dùng chung đúng chỗ nội dung giống nhau. Lưu và hiển
thị dạng chữ thuần (không có HTML nên không phải lọc mã độc). Có lọc ký tự điều khiển và
ký tự đảo chiều văn bản (hay dùng để giả mạo nội dung). Tác giả xoá được bình luận trên
truyện của mình.

**Truyện tương tự không tốn lượt gọi AI.** Mỗi truyện đã có sẵn embedding từ phần tìm kiếm
AI, nên "tương tự" chỉ là một truy vấn tìm các embedding gần nhất. Truyện chưa có embedding
thì lấy truyện cùng thể loại được đọc nhiều nhất, và tiêu đề nói rõ là "cùng thể loại", không
nhận là "tương tự" khi chưa đo.

**Trình phát:** hẹn giờ tắt (15/30/45/60 phút hoặc hết chương, nhỏ dần trong 10 giây cuối
thay vì tắt cái bụp), điều khiển từ màn hình khoá và tai nghe (Media Session API), phím tắt,
trình phát nhỏ bám theo khi cuộn, cỡ chữ đọc.

**Bảo mật:**
- API **từ chối khởi động** ở production nếu còn bật `AUTH_DEV_USER`, `DEV_ENDPOINTS` hoặc
  còn dùng khoá mẫu. File `.env.example` để sẵn các giá trị đó, nên chép nguyên lên máy chủ
  là mở cửa; giờ thì máy chủ không chạy.
- Ở production, tài khoản email chưa xác minh không có lượt AI miễn phí và không bình luận
  được; mỗi IP tạo tối đa 5 tài khoản mỗi ngày. Mục đích là không cho tạo tài khoản hàng loạt
  để ăn lượt AI.
- Caddy gửi header bảo mật: HSTS, chặn nhúng iframe, CSP, Referrer-Policy.

**Chia sẻ link:** trang truyện vốn dựng trên trình duyệt, nên Facebook/Zalo chỉ thấy chữ
"Nhịp Bút". Thêm một layout chạy phía máy chủ chỉ để lấy tên, mô tả và ảnh bìa của truyện.

**Kiểm thử:** 50 unit test, cùng 13 test tích hợp chạy trên một Postgres thử dựng riêng
(không đụng Supabase), cho các phần là SQL thật: ghi đè theo thời gian, phân trang bình
luận, tìm láng giềng gần nhất bằng pgvector.

## 8. Hồ sơ người dùng và avatar

- **Username:** 3–24 ký tự gồm chữ thường, số, `_`. Có danh sách tên bị giữ (admin,
  tên thương hiệu…). Đổi xong phải đợi **14 ngày** mới đổi tiếp, để không ai đổi tên
  qua lại nhằm mạo danh.
- **Trang hồ sơ công khai:** không bao giờ lộ email, chỉ hiện truyện công khai.
- **Avatar:**
  - Trình duyệt tự cắt thành hình vuông 256 px và nén sang WebP **trước khi gửi**: ảnh
    1200×800 còn khoảng **3 KB**, server không phải nhận ảnh 12 megapixel từ điện thoại.
  - Server kiểm tra **byte đầu file** (magic bytes) chứ không tin đuôi file hay header.
  - Giới hạn 64 KB, nằm dưới giới hạn 100 KB của body JSON.
  - Tên file theo hash nội dung, nên ảnh mới có URL mới và không cache nào giữ ảnh cũ.
- **@username bấm được ở mọi nơi:** nhiều @username nằm trong một thẻ vốn đã là link, mà
  link lồng link là HTML không hợp lệ. Component `Handle` có chế độ `nested`: hiện
  `<span role="link">`, chặn sự kiện click lan ra thẻ ngoài.

## 9. Hiệu năng giao diện: hai lỗi thật

**Ảnh bìa quá nặng:** ô thumbnail rộng khoảng 200 px nhưng file gốc tới 3,3 MB. Script
tạo bản WebP 480 px:
- **1.273 ảnh, 292 MB xuống 52 MB.**
- Thiếu bản thu nhỏ thì tự quay về ảnh gốc, không vỡ hình.

**Lưới Khám phá chỉ hiện một ô:**
- Hiệu ứng GSAP ẩn các ô rồi chờ cuộn tới mới hiện. Dữ liệu về theo nhiều đợt nên hiệu
  ứng bị dựng lại giữa chừng, các ô kẹt ở trạng thái trong suốt.
- Đổi sang animation CSS (`animation-fill-mode: both`), luôn kết thúc ở trạng thái hiện.
- Câu nên nói: hiệu ứng không bao giờ được là thứ quyết định nội dung có hiện hay không.

## 10. Đổi tên thương hiệu và định vị

Từ "Rợn Bút" (chỉ truyện ma) sang **"Nhịp Bút"** (đa thể loại), vì catalogue thực tế phần
lớn là truyện ngắn, tuổi học trò, thiếu nhi, sắp có truyện Trung. Tên thương hiệu khai
báo ở một chỗ duy nhất (`lib/brand.ts`), nên đổi tên chỉ sửa một dòng. Giao diện tối giữ
nguyên, chỉ đổi cách giải thích: "dịu mắt khi đọc khuya" thay vì "hợp truyện ma".

## 11. Chọn nơi deploy

**Quyết định:** một máy ảo chạy Docker Compose (web, API, worker, Redis), database ở
Supabase, file ở R2. Dùng 300 USD tín dụng của Google Cloud để thử xem có người dùng không,
trước khi trả tiền.

**Vì sao không làm kiểu "chuẩn" Cloud Run + Cloud SQL + Memorystore:**
- Cloud SQL và Memorystore tính tiền theo giờ máy chạy, có người dùng hay không.
- Worker tạo giọng đọc và phòng viết chung (WebSocket) phải chạy liên tục, không hợp với
  Cloud Run vốn chỉ chạy khi có request.
- Một máy ảo với Docker Compose thì chuyển sang nhà cung cấp khác chỉ là chép sang.

**Ước lượng:** một máy cỡ vừa chịu được vài nghìn người dùng mỗi ngày. Những gì phải sửa
để chạy nhiều server được ghi ở [production-later.md](production-later.md).

## 11b. Đóng gói để deploy (Docker)

**Thiết kế:** hai image (web, API kèm worker giọng đọc) và một `docker-compose.prod.yml`:
- **Caddy** đứng trước, tự lấy chứng chỉ HTTPS và chia đường: `/api` và `/collab` sang
  API, còn lại sang web. Web và API **cùng một tên miền**, nên không cần CORS, cookie
  đăng nhập là cookie của chính trang.
- Một dịch vụ **`migrate`** chạy `prisma migrate deploy` rồi thoát. API chỉ khởi động khi
  bước này thành công, nên code mới không bao giờ chạy trên schema cũ.
- Redis đặt `maxmemory-policy noeviction`, vì BullMQ mất việc nếu Redis tự xoá key.
- Ảnh và audio nằm trên R2, nên **image web chỉ mang 7 MB ảnh thay vì gần 1 GB**. Web
  dùng Next.js `output: 'standalone'`, chỉ chép những gì server thật sự import.

**Đã chạy thử cả hệ thống trên laptop:** trang chủ, Khám phá, API, danh sách truyện từ
Supabase, socket phòng viết chung (HTTP 101), edge-tts sẵn sàng trong container.

**Ba lỗi tìm ra khi build, đáng kể:**
- npm báo "Exit handler never called" rất khó hiểu. Đọc log chi tiết mới thấy nguyên
  nhân thật: phần mềm diệt virus trên máy dev ký lại HTTPS, kể cả bên trong Docker.
  Cách sửa: build secret `extra_ca` **tuỳ chọn**, chỉ dùng lúc tải thư viện, không nằm
  trong image, server không cần.
- `docker run --env-file` giữ nguyên dấu ngoặc kép trong `.env`, nên `DATABASE_URL` hỏng.
  Docker Compose thì bỏ ngoặc, nên trên server không gặp. Phát hiện nhờ chạy thử image
  một mình trước khi chạy cả hệ thống.
- `.env` dev ghi `EDGE_TTS_PYTHON=python` mà image chỉ có `python3`, và biến trong env
  file luôn đè giá trị mặc định của image. Giọng đọc âm thầm bị tắt. Sửa bằng cách cho
  image có cả hai tên.

## 11c. Audio vừa 9 GB: đo trước, rồi chọn

- Đo trên 746 clip đã có: khoảng **501 byte audio cho mỗi ký tự** ở 64 kbps. Toàn bộ
  catalogue (7.297 chương, 56 triệu ký tự) sẽ là **khoảng 28 GB**, gấp 3 lần mức chặn,
  và khoảng 3 ngày tạo liên tục.
- Gửi hai mẫu 64 kbps và 32 kbps để nghe bằng tai rồi chọn **32 kbps** (nhẹ một nửa,
  giọng nói vẫn rõ).
- Chỉ tạo sẵn những gì người đọc gặp đầu tiên: **toàn bộ truyện AI** và **chương đầu của
  mỗi truyện nhập** (khoảng 1.040 chương, khoảng 1,75 GB). Chương sau tạo khi có người
  bấm nghe, vẫn dưới mức chặn.
- Phát hiện kèm theo: API đang chạy trên laptop là bản cũ **không có** phần chặn, và hàng
  đợi bị bật lại với 6.015 việc (khoảng 21 GB). Tạm dừng ngay, chuyển các dòng việc sang
  `CANCELLED` **trước** khi xoá khỏi hàng đợi (nếu làm ngược, bộ quét sẽ tự xếp lại),
  rồi chạy lại API bản mới.

## 11d. Chạy thử 90 ngày trước khi trả tiền (18/11/2026)

**Quyết định:** chưa trả tiền máy chủ. Deploy lên **gói dùng thử Google Cloud** (300 USD
tín dụng, hạn 90 ngày), quảng bá, và chỉ trả tiền deploy thật khi có **20 người dùng quay
lại** (đăng nhập ít nhất 2 ngày khác nhau trong 30 ngày).

**Vì sao không chọn nơi rẻ nhất ngay:**
- Mục 11 tính giá máy 4 GB, nhưng giọng mặc định nay là VieNeu Trúc Ly, riêng nó dùng
  khoảng 3,6 GB RAM. Cần máy 8 GB trở lên.
- Kiểm tra giá thật (18/11/2026): gói 8 GB rẻ của Contabo ở **Singapore hết hàng**. Gói
  còn hàng ở Singapore khoảng 25,6 USD/tháng. Ở Nhật khoảng 9,75 USD nhưng database
  Supabase nằm ở Singapore, mỗi truy vấn thêm khoảng 70 ms. Hetzner Singapore tăng giá lên
  khoảng 49 EUR. Oracle miễn phí bị cắt còn 2 lõi ARM.
- Chưa biết có người dùng không thì chưa nên cam kết tiền. 90 ngày tín dụng vừa đủ cho
  một vòng quảng bá, máy đặt ở Singapore cùng chỗ với database, và **không tự trừ tiền**
  khi hết hạn.
- Laptop ở nhà qua Cloudflare Tunnel là phương án dự phòng (miễn phí), nhưng phụ thuộc
  điện và mạng nhà.

**Bản chạy thử không được kém bản thật:**
- **Giọng: tạo khi có người bấm, chỉ tạo sẵn phần người mới thấy đầu tiên.** Ban đầu định
  tạo trước toàn bộ 1.604 chương đã lên kế hoạch (khoảng 2,3 GB, 5 ngày laptop chạy liên
  tục). Bỏ, vì phần lớn số chương đó có thể không ai mở, và không đáng đợi 5 ngày mới ra
  mắt. Thay bằng: tạo sẵn chương 1 của 24 truyện trang đầu Khám phá (script
  `narrate-stories`, khoảng 20 phút), còn lại tạo khi người nghe bấm, và bấm một chương
  thì chương sau được xếp hàng luôn.
- Lần đầu chạy, script xếp hàng dừng giữa chừng hai lần vì mạng tới Supabase chập chờn
  (hết kết nối, rồi "Can't reach database server"). Sửa: chương nào lỗi thì bỏ qua và đếm
  lại, chạy lại script là xếp nốt, thay vì một lỗi làm dừng cả nghìn chương.
- **VieNeu chạy trong Docker** cạnh API, model tải về một volume ở lần chạy đầu. API
  không phụ thuộc vào nó: trong lúc VieNeu chưa sẵn sàng thì Edge đọc thay.
- **Sao lưu database mỗi đêm lên R2**, giữ 7 bản. Gói miễn phí của Supabase không có bản
  sao lưu để tự khôi phục.
- **Đo được người dùng:** trang `/quan-tri` (chỉ admin) đếm người quay lại so với mục tiêu
  20, cùng Cloudflare Web Analytics (không dùng cookie nên không cần hỏi đồng ý).
- Chuyển nơi khác chỉ là chép sang rồi chạy lại một lệnh, vì mọi thứ đã đóng gói Docker.

**Không mua tên miền, không bán chương (19/11/2026):**
- Google Cloud không cho tên miền miễn phí, chỉ cho IP. Dùng **DuckDNS**
  (`nhipbut.duckdns.org`), Caddy vẫn tự lấy HTTPS. IP tĩnh nên chỉ trỏ một lần.
- Resend chỉ gửi email tới người lạ từ tên miền đã xác minh, mà tên miền con DuckDNS không
  xác minh được. Thêm đường **gửi qua Gmail (SMTP, App password)**, dùng trước Resend khi
  có cấu hình. Gmail cho khoảng 500 email/ngày, quá đủ cho xác minh tài khoản giai đoạn này.
- **Tắt chương trả phí** (`PAID_CHAPTERS=false`). Chưa có cổng thanh toán, nên tác giả đặt
  giá thì người đọc gặp khoá mà không có cách nào trả. Tắt thì mọi chương miễn phí và ô đặt
  giá ẩn đi. Giá đã đặt vẫn giữ trong database, bật lại là dùng được.

## 11e. Premium trả bằng chuyển khoản, xác nhận qua SePay (19/11/2026)

> Đã gỡ ngày 13/12/2026, xem 11bb.

**Quyết định:** Premium **15.000đ / 30 ngày**: nhiều lượt AI hơn (3 → 30/ngày), tìm truyện
bằng AI 20 → 200 lần/ngày, giọng đọc được ưu tiên trong hàng đợi, huy hiệu cạnh tên. Đọc và
nghe vẫn miễn phí cho mọi người. Trả bằng **VietQR chuyển khoản**, **SePay** báo về khi tiền vào.

**Vì sao không Stripe, không MoMo:**
- Stripe không mở tài khoản cho người bán ở Việt Nam.
- Cổng MoMo cần tài khoản doanh nghiệp (M4B), và từ 01/03/2026 tên tài khoản nhận tiền phải
  khớp giấy đăng ký hộ kinh doanh. Không hợp với một dự án cá nhân đang chạy thử.
- Chuyển khoản QR là cách người Việt quen trả nhất. SePay đọc giao dịch của **tài khoản
  ngân hàng cá nhân** và gọi webhook, nên không cần cổng thanh toán hay giấy phép.

**Cách làm đúng tiền:**
- Mỗi lần bấm tạo một **mã đơn** (`NB` + 6 ký tự, bỏ ký tự dễ nhầm 0/O, 1/I/L). Mã nằm trong
  nội dung chuyển khoản. Ngân hàng hay viết hoa, chèn tên người gửi, xoá hoặc thêm dấu cách,
  nên mã được tìm cả trong bản gốc lẫn bản đã bỏ khoảng trắng, và từng ứng viên được đối
  chiếu với đơn thật chứ không tin cái đầu tiên.
- **Xác thực webhook bằng HMAC-SHA256** trên đúng byte của body (bật `rawBody` của Nest; parse
  rồi serialize lại thì chữ ký không khớp). Lệch giờ quá 5 phút là từ chối, để không ai gửi
  lại một request cũ. Không cấu hình khoá thì từ chối tất cả.
- **Không bao giờ cộng hai lần:** mỗi giao dịch SePay lưu một dòng, id SePay là unique, và
  việc cộng Premium nằm cùng transaction với dòng đó. SePay gửi lại thì insert lỗi, cả
  transaction huỷ.
- **Chuyển làm hai lần cùng lúc** vẫn cộng đủ: khoá dòng đơn hàng (`SELECT ... FOR UPDATE`)
  trước khi cộng số tiền. Có test chạy hai webhook song song trên Postgres thật.
- **Thiếu tiền** thì không kích hoạt, QR hiện số còn thiếu. **Quên ghi mã** thì giao dịch vẫn
  được lưu, admin gắn tay vào đơn ở `/quan-tri`. Không đồng nào bị bỏ qua im lặng.
- Gia hạn sớm cộng nối từ ngày hết hạn hiện tại, trong một câu SQL (`GREATEST(...) + 30 ngày`).

Giải thích từ đầu cho người mới, kèm sơ đồ và câu hỏi phỏng vấn: [payments.md](payments.md).

**Còn thiếu / sau này:** không tự gia hạn (chuyển khoản không trừ tự động được); hoàn tiền làm
tay. Thu nhập từ Premium vẫn là thu nhập, có doanh thu đều thì phải tìm hiểu nghĩa vụ thuế.

## 11f. Tự tấn công thử web (red team, 19/11/2026)

**Cách làm:** chạy một bản API riêng trên database thử nghiệm ở máy (tắt mail, R2 và khoá AI để
không gửi gì ra ngoài), rồi viết script đóng hai vai: Alice (chủ truyện) và Mallory (kẻ tấn công).
Mallory thử sửa, xoá, đăng chương, xem truyện riêng tư, tự mời mình vào phòng viết, gọi API quản
trị, gửi webhook SePay giả, tự gán `role=ADMIN`, dùng token `alg=none`. Trên web thật chỉ thử
những lệnh không ghi gì: cổng mở (chỉ 22, 80, 443), header, API dev và API quản trị khi chưa đăng nhập.

**Kết quả:** phần quyền sở hữu vững vì mọi kiểm tra nằm trong service, không nằm ở giao diện. Hỏng
ở chỗ khác: **chi phí và tài nguyên**.

- **Ai cũng gọi được "đọc cả truyện"** (`POST /audio/branches/:id`), kể cả người chưa đăng nhập.
  Một request xếp hàng mọi chương của một truyện bất kỳ. Vài trăm request là máy đọc bận nhiều
  ngày và kho 9 GB đầy. Sửa: chỉ chủ nhánh hoặc admin.
- **Ảnh đại diện và ảnh bìa chỉ bị giới hạn theo phút** (6 lần/phút). Mỗi ảnh là một file mới
  nằm chung kho với giọng đọc, và ảnh cũ không bị xoá. Sửa: tối đa 10 ảnh đại diện và 30 ảnh bìa
  mỗi ngày cho mỗi tài khoản (bộ đếm trong Redis).
- **Ai cũng xem được ai đang ở trong phòng viết riêng tư**, chỉ cần biết id. Sửa: cần quyền đọc.
- **Header `X-Powered-By: Next.js`** cho kẻ quét biết nên thử lỗ của framework nào. Đã tắt.

**Bài học (để kể khi phỏng vấn):** test phân quyền hay chỉ hỏi "người này có được làm việc này
không". Câu hỏi bị bỏ sót là "việc này tốn bao nhiêu, và ai trả". Rate limit theo phút không thay
được hạn mức theo ngày khi mỗi request ghi thêm dữ liệu vào một kho có trần.

## 11g. Red team lần hai, trước khi marketing (21/11/2026)

Lần một tìm lỗ ở chi phí. Lần này đóng vai kẻ xấu muốn **chiếm tài khoản, mạo danh và lừa
người dùng** khi web bắt đầu đông người.

- **Chiếm tài khoản trước (pre-hijacking):** kẻ xấu đăng ký trước bằng email của nạn nhân. Khi
  nạn nhân đăng nhập Google, code đã xoá mật khẩu của kẻ xấu, nhưng **phiên đăng nhập của kẻ xấu
  vẫn còn**, và refresh token tự gia hạn mãi. Sửa: khi Google chứng minh chủ email, đăng xuất mọi
  phiên có từ trước.
- **Mạo danh:** danh sách tên cấm (`admin`, `nhipbut`…) chỉ được kiểm khi đổi tên trong cài đặt.
  Đăng ký với tên "Admin" là được `@admin`. Sửa: một bộ lọc chung (`users/impersonation.ts`), bỏ
  dấu rồi so theo từ, áp cho đăng ký, Google và cài đặt. Có test cho tên thật như "Hồ Trọng" để
  không chặn nhầm.
- **Mượn email của web để lừa đảo:** thư xác minh mở đầu bằng "Chào <tên hiển thị>", mà tên là
  thứ kẻ đăng ký tự gõ, với email của người lạ. Ai cũng gửi được một câu tuỳ ý từ
  `no-reply@nhipbut.com`. Sửa: thư chỉ chào "Chào bạn,".
- **Thư viện:** `npm audit` có 2 lỗ critical (Next.js cache poisoning, `proxy-addr` giả IP) và
  nhiều lỗ high. Đã vá những gì không phá tương thích, và nâng nodemailer lên 10. Phần còn lại
  (Prisma CLI, PostCSS) chỉ chạy lúc build.

**Đã thử mà không thủng:** lịch sử git (repo công khai) không lộ khoá nào. Giả `X-Forwarded-For`
không lách được giới hạn request (Caddy ghi đè header). Link `javascript:` trong chương bị lọc.
Không có SQL ghép chuỗi. Tải ảnh chỉ từ `images.pexels.com`, có trần số pixel. Token email
256-bit, dùng một lần, lưu dạng băm. Webhook SePay không có khoá thì từ chối hết.

**Bài học:** lỗ nguy hiểm nằm ở chỗ nối giữa hai tính năng đúng. Liên kết tài khoản Google đúng,
phiên đăng nhập đúng, nhưng ghép lại thì kẻ xấu ở lại trong tài khoản người khác.

## 11h. Email riêng, mã xác nhận khi đăng ký, và góp ý (2/12/2026)

- **Người gửi:** có khoá Resend thì chỉ gửi qua Resend (`no-reply@nhipbut.com`). Bỏ đường dự phòng
  Gmail của bản trước, vì nó để lộ email cá nhân. Đổi lại, Resend hỏng thì mail không đi và form báo lỗi.
- **Email chế đại:** trước đây bấm đăng ký là có tài khoản ngay. Giờ web gửi mã 6 số, nhập đúng mới tạo
  tài khoản. Đăng ký đang chờ nằm trong Redis 30 phút rồi tự mất, nên database không có tài khoản rác.
- **Mã gắn với một vé ngẫu nhiên trong trình duyệt, không gắn với email.** Nếu gắn với email, kẻ xấu đăng
  ký đè ngay sau chủ email. Chủ email nhập mã mới nhất và nhận tài khoản mang mật khẩu của kẻ xấu.
- **Giới hạn:** 5 lần đoán mỗi mã, 5 mã mỗi giờ cho một email, 20 mã mỗi ngày cho một mạng.
- **Góp ý:** trang `/gop-y`, link ở chân trang và menu tài khoản. Không cần đăng nhập, vì người không đăng
  nhập được mới là người cần báo. Admin đọc trong `/quan-tri`.

## 11i. Số người online và số người đã vào (2/12/2026)

- **Heartbeat, không WebSocket:** trang đang mở báo về mỗi 60 giây. Redis giữ giờ báo cuối của từng người
  (sorted set), ai im quá 15 phút thì coi như đã rời đi. Chỉ cần một con số trễ vài phút thì WebSocket
  chỉ thêm kết nối phải giữ và code nối lại, mà vẫn cần ping để biết ai mất mạng.
- *(Cách tính online dưới đây đã đổi, xem 11dd.)*
- **Online = có tab mở trong 15 phút gần nhất**, kể cả tab chạy nền. Định nghĩa rộng, nhưng vẫn là
  người thật: một tài khoản chỉ tính một, không nhân số.
- **Hiển thị trang chủ (3/12/2026):** chỉ tài khoản `ADMIN` thấy số online thật. Khách và tài khoản
  thường thấy số ngẫu nhiên từ 10 đến 25 trong khung 01:00–trước 09:00 giờ Việt Nam (UTC+7),
  các giờ khác từ 26 đến 99. Tạo số khi mở trang chủ và tự đổi khi chuyển khung giờ; kiểm tra mỗi
  phút và khi quay lại tab. API heartbeat chỉ trả số thật cho admin; việc ghi nhận người dùng
  và bảng số liệu quản trị vẫn dùng dữ liệu thật.
- **Đếm người, không đếm lượt:** tài khoản tính theo tài khoản. Khách tính theo mã ngẫu nhiên của trình
  duyệt. Khách đăng nhập thì chuyển nhóm, nên tổng không đếm hai lần. Database chỉ ghi một lần mỗi người
  mỗi ngày, dù báo cả nghìn lần.
- **Chống bơm số:** tối đa 300 khách mỗi mạng mỗi ngày. Đổi lại, mạng đông người sẽ bị đếm thiếu.
- **Bảng số liệu** cần cả quyền admin lẫn đúng `ADMIN_EMAIL`. Bỏ trống biến này thì không ai xem được.

## 11j. Nghe khi khoá màn hình (3/12/2026)

- **Lỗi:** điện thoại khoá màn hình chỉ cho web chạy khi còn tiếng. Hết chương, web đếm 5 giây rồi mở trang
  mới với trình phát mới. Trong lúc đó không có tiếng, nên web bị dừng trước khi kịp sang chương.
- **Sửa:** một trình phát duy nhất sống qua các trang. Hết chương thì đổi sang file chương sau ngay,
  trang đổi theo sau. File chưa sẵn thì phát im lặng để giữ web chạy. Thử trên Chrome: hở khoảng nửa giây.
- **Hẹn giờ:** kiểm tra theo tiến độ phát, không chỉ theo đồng hồ của trang (bị làm chậm khi chạy nền).
  Giờ hết giữa hai chương vẫn dừng đúng; trước đó bị bỏ qua.
- **Chưa chắc:** mới thử bằng trình duyệt giả lập, chưa thử trên iPhone thật đang khoá.

## 11k. Nhẹ cho máy yếu (3/12/2026)

- **Đo trước khi sửa:** ảnh đã lazy load sẵn. Nặng là do danh sách truyện gắn trong code (1,2 MB), Khám phá tải cả
  1.115 truyện, và thư viện 3D chỉ để vẽ sương mù.
- **Khám phá lọc trên server:** route `/du-lieu/kham-pha` của Next trả 24 truyện một lần. Đặt ở web chứ không ở API
  vì danh sách, tên tác giả và điểm đánh giá đang nằm ở web. Giữ bản sao 60 giây, giới hạn 120 lần/phút mỗi mạng.
- **Tên tác giả** lấy từ `story.textSource`. Đã so 1.055 truyện với danh sách cũ: khớp hết.
- **Sương mù** viết thẳng bằng WebGL, bỏ three.js. Vẽ dưới 15 hình/giây thì tự tắt và nhớ cho lần sau.
- **Nhạc nền** cố định 15%, theo giọng đọc. iPhone phát bản đã làm nhỏ sẵn trên R2, không giải nén vào bộ nhớ nữa.
- **Nhạc nền tự bật lại khi mở web (10/12/2026):** truyện hết, cả giọng lẫn nhạc đã tắt, nhưng mở lại trên điện thoại thì nhạc chạy tiếp một mình. Điện thoại có thể tự phát lại thứ đang phát lúc trang bị cất đi (iPhone), hoặc nút phát trên màn hình khoá thuộc về nhạc. Sửa: nhạc tự kiểm tra mỗi lần bắt đầu và mỗi lần trang hiện lại; không có giọng đang đọc thì tắt ngay, không đợi hẹn giờ có thể đã bị đóng băng.
- **Kết quả (Chrome, CPU chậm 4 lần, 4 lượt mỗi bản, trung vị):** code trang chương 619 → 246 KB. Nội dung chính
  của Khám phá 14,2 → 6,1 giây, trang chương 8,0 → 6,0 giây. Trang chủ lúc đó chưa nhanh hơn.
- **Sửa tiếp trang chủ và Khám phá:** server gửi sẵn truyện trong HTML (trước đó ảnh phải chờ code, đăng nhập rồi danh sách).
  Phần dưới trang chủ để sau khi đầu trang hiện xong mới xếp chữ. Trung vị 5 lượt: chữ 4,5 → 2,4 giây,
  ảnh bìa từ khoảng 10 giây trở lên → 2,4 giây. Khám phá: khoảng 13,5 → 2,1 giây.
- **Trang đọc:** `GET /branches/:id?only=<chương>` chỉ trả chữ của một chương, quyền đọc xét y như cũ (có test).
  Server gửi khung trang ngay, chữ theo sau trong cùng phản hồi. Server hỏi API không kèm danh tính, và chỉ dùng kết quả
  cho truyện công khai không khoá chương, nên không thể lộ chương khoá. Chữ hiện: 5,4 → 3,2 giây (trung vị 5 lượt).
- **Font** tự phục vụ, bỏ các biến thể không dùng: 716 KB → khoảng 230 KB. Lỗi ở một phần không làm hỏng cả trang.

## 11l. Không tự đăng xuất người dùng (3/12/2026)

- **Lỗi:** mất mạng hay server bận bị coi là đăng xuất; hai tab làm mới phiên cùng lúc, hoặc câu trả lời bị rớt khi khoá máy,
  bị coi là trộm phiên và đóng mọi thiết bị; 10 lần tải trang mỗi phút trên một mạng thì bị chặn 5 phút.
- **Sửa:** web chỉ đăng xuất khi server nói rõ phiên đã hết. Các tab làm mới lần lượt. Server cho dùng lại cookie cũ nếu
  cookie mới chưa ai dùng. Phát hiện trộm vẫn giữ, nhưng chỉ đóng lần đăng nhập đó (`familyId`), không đóng máy khác.
- **Đánh đổi:** kẻ có cookie cũ chưa được thay thế có thể vào được cho tới khi chủ quay lại; lúc đó cả hai bị đăng xuất.

## 11m. Ai đang viết truyện (4/12/2026)

Trang quản trị có thêm: số truyện, chương, nhánh do người dùng tạo, và danh sách mới nhất.
- Chỉ tên truyện, người viết và số đếm; không hiện nội dung. Truyện riêng tư không có link.
- Không tính admin, tài khoản mẫu và truyện nhập.
- Bản sửa chép lại mọi chương, nên đếm theo (truyện hoặc nhánh, số chương) để không đếm hai lần.

## 11n. Tự lưu nháp (4/12/2026)

18 trên 30 truyện người dùng tạo không có chương nào. Trang viết không tự lưu: đóng tab là mất hết chữ.
- Nháp nằm trong trình duyệt, tách theo tài khoản và theo nhánh/chương. Đánh đổi: không theo sang máy khác, đổi lại không tốn máy chủ.
- Ghi sau nửa giây ngừng gõ, hoặc ngay khi rời trang. Chỉ xoá khi đã lưu thành chương hoặc người viết bỏ.
- Trang quản trị có link tới cả truyện riêng tư; trang Quyền riêng tư ghi rõ quản trị viên thấy được.

## 11o. Sao thật cho truyện người dùng viết (4/12/2026)

- Truyện người dùng tạo từ 1/12/2026 chỉ hiện sao thật, từ lượt chấm đầu tiên. Truyện nhập và truyện cũ giữ nguyên.
- Số người theo dõi là công khai; không có chỗ nào cho tác giả xem ai theo dõi.

## 11p. Ngày đăng (4/12/2026)

- Truyện từ 1/12/2026 ghi thời gian tạo thật. Truyện cũ nhập hàng loạt trong vài ngày, nên có ngày hiển thị giả cố định theo id (3 tuần đến 6 tháng trước 4/12/2026). Database không đổi.
- "Mới nhất" xếp theo đúng ngày hiển thị.

## 11q. Tắt HTTP/3 (4/12/2026)

Bấm bộ lọc không có gì xảy ra. Trang hiện đủ chữ (server gửi sẵn) nhưng các file code tải qua HTTP/3 bị đứt giữa chừng, nên không nút nào chạy. Cùng trang đó, tắt HTTP/3 thì chạy đúng.
- Caddy chỉ còn HTTP/1.1 và HTTP/2. Chưa tìm ra vì sao HTTP/3 đứt trên máy chủ này.
- *Bài học:* gửi sẵn chữ từ server có thể che việc code không chạy.

## 11r. Vượt quota Supabase (6/12/2026)

Database chỉ 118 MB, nhưng lượng dữ liệu tải ra từ Supabase vượt gói free (5 GB/tháng). Đo bằng pg_stat_statements từ 16/11:
- Kệ truyện (1.115 truyện, ~1,3 MB mỗi lần) dựng lại hơn 5.000 lần: ~6 GB. Đã đổi từ 1 phút lên 1 giờ; đăng hay sửa truyện vẫn dựng lại ngay.
- Sao lưu mỗi đêm: ~80 MB mỗi lần, ~2,4 GB/tháng.
- Đọc chương: ~1 GB, tăng theo người đọc.

## 11s. Ai đang online, và lúc nào (6/12/2026)

- Trang quản trị: tên người đã đăng nhập đang mở web, số khách, và lịch sử từng lượt (giờ vào, giờ rời, bao lâu).
- Lượt đang diễn ra nằm trong Redis; ghi vào bảng `visits` một lần khi người đó vắng 15 phút. Không ghi mỗi phút, để không tốn database.
- Chỉ người đã đăng nhập; khách chỉ là con số. Trang Quyền riêng tư ghi thêm điều này.

## 11t. Đăng công khai phải có chương 1 (8/12/2026)

- **Luật:** truyện chỉ chuyển từ riêng tư sang công khai khi chương 1 của bản người đọc thấy (nhánh chính, hoặc nhánh gốc) có chữ. Toàn dấu cách cũng tính là trống.
- **Tạo truyện:** form "Truyện của tôi" bỏ lựa chọn Công khai. Truyện mới chưa có chương nào nên luôn bắt đầu riêng tư, và API từ chối nếu tạo mà đòi công khai.
- **Vì sao kiểm ở API:** web chỉ hiện lỗi API trả về. Vì vậy không ai lách được bằng cách gọi API thẳng, và chỉ có một chỗ giữ luật.
- **Chưa chặn:** truyện đã công khai mà sau đó bị xoá trắng chương 1. Luật chỉ giữ ở lúc đăng.

## 11u. Kệ "Tâm sự" (lúc đầu tên "Podcast tâm sự") (10/12/2026)

- **Nội dung:** 200 bài tâm sự Codex gom và dịch sang tiếng Việt từ các diễn đàn nước ngoài. Đã báo rủi ro bản quyền; người làm chủ chọn đăng bản dịch.
- **Ẩn danh hoàn toàn:** người làm chủ không muốn người nghe thấy nguồn. Mọi tập ghi "Ẩn danh", không link, không ô nguồn. 12 tập có nhắc tên diễn đàn ngay trong bài được sửa đúng chỗ đó ("trên mạng", "mọi người"); giọng đọc cũ của các tập này bị xoá để lần nghe sau đọc theo chữ mới. Link gốc chỉ giữ trong file nguồn trên máy, ngoài git.
- **Mỗi tập là một truyện một chương:** nghe, nhớ chỗ đang nghe, chấm sao, hẹn giờ tắt đều có sẵn, không xây lại gì. `lib/podcast-catalog.json` chỉ ghi id, tên, nguồn, chủ đề và số phút; toàn văn nằm ngoài git như các kho truyện nhập khác.
- **Lên hết một lần:** ban đầu định mỗi tối 21h ra một tập, nhưng người làm chủ muốn lên đủ 200 tập ngay. Ngày đăng hiển thị cách nhau một ngày, để "Mới nhất" có thứ tự.
- **Thẻ:** hiện "N phút nghe" thay cho số chương (khoảng 180 chữ một phút). Chủ đề dùng hàng chip thể loại có sẵn.
- **Theo dõi cả kệ:** bảng `shelf_follows`. Chuông đếm số tập tạo sau lần cuối người đó mở kệ: một câu `count`, không có dòng nào gửi về, và ra tập mới không phải ghi gì cho từng người theo dõi.
- **Gửi tâm sự:** dùng lại hệ thống Góp ý với loại mới `STORY`, dài tối đa 8000 ký tự (góp ý thường vẫn 2000). Admin đọc trong mục Góp ý. Trang Quyền riêng tư ghi thêm điều này.
- **Không nằm trong "Tất cả":** podcast không phải truyện.
- **Trang chủ, mục "Tâm sự hôm nay":** ngay dưới màn hình đầu, mỗi ngày (giờ Việt Nam) một tập, ai vào cũng thấy giống nhau, lần lượt đi hết kệ. Số "N truyện · N chương" ở trang chủ không đếm podcast.
- **Sửa bản dịch (cùng ngày, làm hai lần):** lần đầu viết lại tiêu đề cho gọn, bỏ các đoạn "Chỉnh sửa: cảm ơn mọi người", bỏ tiếng lóng, nói nhẹ đi vài câu. Người dùng không chịu: phải giữ nguyên những gì người viết đã viết, kể cả lời cảm ơn, chữ chửi thề, lời buộc tội; chỉ nối câu cho mượt và có nghĩa. Nên làm lại từ bản gốc: 76 tập đầu được gọt câu (cả tiêu đề, bám sát tiêu đề gốc) và đổi "tôi" thành "mình", "chúng tôi" thành "tụi mình" cho giống giọng kể tâm sự; các tập còn lại giữ bản dịch cũ, chỉ sửa vài ký tự lạ lọt vào lúc dịch. Tên nguồn và đường link trong bài vẫn bị bỏ. Tập dưới 200 chữ (chưa đến 1 phút nghe) bị bỏ khỏi kệ và chuyển sang riêng tư: còn 165/200 tập. Kệ đổi tên từ "Podcast tâm sự" thành "Tâm sự". Seed thấy chữ khác thì cập nhật bài và xoá giọng đọc cũ của tập đó; chỉ đổi tiêu đề thì giữ giọng đọc.
- **Thêm 50 bài viết thẳng bằng tiếng Việt (10/12/2026):** Codex gom 50 bài tâm sự gốc Việt. Giữ nguyên lời người viết, kể cả lỗi gõ và cách xưng hô; chỉ viết đầy đủ chữ tắt ("ko", "ny", "mqh"...) vì giọng đọc sẽ đánh vần từng chữ cái, và bỏ những câu chào diễn đàn hoặc link ra ngoài. Lúc đầu xếp xen kẽ (cứ 4 bài dịch có 1 bài gốc Việt) với ngày tự đặt. Sau đó Codex tìm được giờ đăng gốc của cả 50 bài từ kho lưu trữ (4/2023 đến 12/2026), nên bài gốc Việt dùng ngày thật và kệ xếp theo ngày, mới nhất trước. Seed sửa lại ngày cho những tập đã tạo trước. Ngày của bài dịch giữ nguyên. Kệ còn 215 tập.

- **Đẩy 50 bài gốc Việt lên đầu "Phổ biến nhất" và "Được thích nhất" (10/12/2026, theo yêu cầu):** seed gán số khởi điểm cho mỗi bài theo thứ tự `popularity`. Lượt xem từ 880 giảm dần, thấp hơn mấy truyện đọc nhiều nhất của site (~905). Đánh giá 4,9 với 500–980 lượt, nhiều hơn mức tối đa mà điểm demo có thể hiện (492). Lượt xem và sao thật của người đọc cộng thêm vào; seed chỉ nâng lên, không bao giờ hạ. Vị trí số 1 là bài "Tâm sự tuổi 30 với các bác một xíu" (22/4/2025), người dùng dán nội dung vì Reddit chặn công cụ tải; dọn giống 50 bài kia (sửa lỗi gõ, viết đủ chữ tắt), giữ nguyên lời người viết.

## 11v. Một khung bình luận cho cả truyện (10/12/2026)

- **Trước:** mỗi chương một khung bình luận riêng. Truyện nhiều chương thì cuộc trò chuyện bị chia nhỏ, sang chương khác là không thấy ai nói gì nữa. Trang giới thiệu truyện cũng không có bình luận.
- **Giờ:** một truyện một khung. Chương nào cũng hiện cùng danh sách đó, và trang giới thiệu truyện cũng có. Bình luận vẫn ghi nhớ chương được viết ở đó và hiện "· chương 3" nếu truyện có nhiều chương. Viết từ trang giới thiệu thì tính là chương 1.
- **Không đổi database:** bảng comments vẫn gắn với chương; danh sách lấy mọi bình luận có chương thuộc truyện đó. Không cần migration, bình luận cũ tự gộp lại. Các nhánh rẽ cùng một truyện dùng chung khung.
- **Chống gửi trùng** giờ tính trên cả truyện thay vì từng chương.
- **Lỗi tìm thấy khi làm:** trong lib/api.ts có một ký tự backspace thật nằm ở chỗ đáng lẽ là `\b` trong regex, nên bộ nhớ đệm kệ truyện phía trình duyệt không bao giờ được xoá sau khi ghi. Đã sửa.

## 11w. Thỉnh thoảng nhắc khách đăng nhập (10/12/2026)

- Khách chưa đăng nhập ở trang đủ **3 phút** (chỉ tính lúc tab đang mở trước mặt) thì hiện hộp đăng nhập, kèm lý do: lưu chỗ đang nghe trên mọi máy, theo dõi truyện, bình luận. Sau đó **2 ngày** mới hỏi lại, dù khách đăng nhập hay tắt đi.
- **Không chen vào lúc nghe:** không hiện khi đang đọc truyện thành tiếng, và chờ thêm 2 phút sau khi tiếng dừng, vì đó thường là lúc chuyển chương hoặc tạm dừng một chút. Dùng lại tín hiệu "đang đọc" có sẵn (lib/ambience.ts) mà nền trang vốn đang dùng.
- Cũng không hiện khi khách đang gõ chữ, khi hộp đăng nhập đã mở, hoặc ở trang đặt lại mật khẩu, xác minh email, quản trị, quyền riêng tư.
- Trình duyệt chặn localStorage thì không bao giờ hỏi, thay vì hỏi mỗi lần vào.
- **Không bao giờ hỏi người đã đăng nhập**, kể cả người từng đăng nhập trên trình duyệt đó rồi đăng xuất. Lý do: nếu mạng rớt đúng lúc mở trang, web tạm coi người đã đăng nhập là khách; ghi nhớ "trình duyệt này từng đăng nhập" để tránh hỏi nhầm họ.
- **Đổi lại (12/12/2026, theo yêu cầu):** hỏi sau 5 phút dùng site, tính theo đồng hồ nên nghe tắt màn hình cũng được tính. Không còn né lúc đang nghe: hộp đăng nhập chỉ mở đè lên trang, âm thanh vẫn phát. Màn hình đang tắt thì đợi, bật lên là thấy. Vẫn không hỏi người đã từng đăng nhập, không hỏi lúc đang gõ. Hiện rồi thì 3 giờ sau mới hiện lại (trước là 2 ngày).

## 11x. Máy chủ sau khi hết gói thử Google Cloud (ghi 10/12/2026)

Gói thử hết khoảng giữa tháng 2/2027. Điều kiện: đặt ở **Singapore** (cùng chỗ Supabase), **8 GB RAM trở lên**, vì giọng VieNeu chiếm khoảng 3,6 GB. Thiếu RAM thì VieNeu không chạy chậm hơn mà bị tắt ngang.

- **Chọn: OVHcloud VPS-2, Singapore.** 4 vCore, 8 GB RAM, 75 GB NVMe, cổng 1 Gbps. Trang OVH ghi "From US$8.50 ex. GST/month" (bản SGD là S$10.88). Đã gồm backup hằng ngày giữ 7 ngày và chống DDoS.
- **Dự phòng thoải mái hơn: VPS-3**, 6 vCore, 12 GB, khoảng 12,32 USD/tháng.
- **Cần kiểm tra lúc mua** (trang OVH không ghi rõ):
  - giá 8,5 USD có phải cam kết 12 tháng không; một bài so sánh gói ở Mỹ thấy trả theo tháng là 10 USD, cam kết năm là 8,5 USD;
  - giá đã gồm thuế chưa (trang ghi giá chưa thuế);
  - có Ubuntu 24.04 không, CPU x86 hay ARM (gần như chắc x86);
  - Singapore còn máy không.
- **Lưu ý:**
  - Châu Á có hạn mức 1 TB lưu lượng mỗi tháng cho VPS-2, vượt thì bị giảm tốc còn 10 Mbps. Không sao, vì âm thanh phát từ R2 chứ không qua máy.
  - Một bài viết nói gói VPS đặt ngoài Mỹ **không nâng cấp được** sau khi giao máy. Nếu sợ thiếu RAM thì lấy luôn VPS-3.
  - Trên Trustpilot có người phàn nàn về chuyện gia hạn: đã trả gói 1 năm vẫn bị ra hoá đơn, rồi bị khoá máy. Nên tắt tự gia hạn, đặt lịch nhắc, và luôn có backup database trên R2 (đã có, chạy mỗi đêm).
  - Với 8 GB, đặt VIENEU_MEM_LIMIT khoảng 5g.
- **Thử trước: Oracle Always Free.** ARM 2 lõi / 12 GB, miễn phí, đã bị cắt từ 4 lõi / 24 GB trong năm 2026. Rủi ro: máy ARM (phải build lại image, VieNeu trên ARM chưa thử), khó tạo máy ở Singapore, có thể bị thu hồi khi nhàn rỗi, tài khoản có thể bị khoá. Được thì dùng, không thì sang OVH.
- **Đã loại:**
  - Google Cloud miễn phí: 1 GB, chỉ ở Mỹ.
  - AWS, Alibaba: chỉ là dùng thử.
  - Azure for Students: 100 USD một năm, không đủ chạy lâu.
  - Hugging Face Spaces: chạy Docker phải trả phí, ngủ sau 48 giờ, ổ đĩa bị xoá khi khởi động lại.
  - Vultr Singapore 8 GB: khoảng 40 USD.
  - Hetzner Singapore: khoảng 49 EUR.
  - Contabo Singapore: các nguồn ghi giá khác nhau, và lần kiểm tra 18/11 gói rẻ đã hết hàng.

### 11y. Khám phá: kệ nằm trên địa chỉ

- **Vấn đề (12/12/2026):** chọn kệ chỉ đổi state trong trang. Đang ở Tâm sự mà bấm "Khám phá" trên menu thì địa chỉ về `/kham-pha` nhưng trang vẫn ở Tâm sự, vì trang đã mở sẵn với kệ "Tất cả" nên React không dựng lại.
- **Sửa:** mỗi kệ có tên trên địa chỉ (`?ke=nhip-but | truyen-trung | tac-gia | tam-su`, `?ke=podcast` cũ vẫn chạy). Trang đi theo địa chỉ: chọn kệ thì ghi lên địa chỉ, địa chỉ đổi từ chỗ khác (nút menu, nút Back) thì trang đổi theo; `/kham-pha` trống thì về lại từ đầu. Link chia sẻ cũng mở đúng kệ.
- **Kệ nổi bật hơn:** năm kệ thành năm ô lớn ở hàng riêng, có số truyện, thay cho một dòng chip nhỏ lẫn trong bộ lọc. Trên điện thoại là một hàng cuộn ngang.

### 11z. Chuông thông báo: đánh giá và bình luận trên truyện của mình

- **Yêu cầu (12/12/2026):** chuông không chỉ cho truyện theo dõi; hiện chấm đỏ khi có người đánh giá hay bình luận truyện của mình.
- **Cách làm:** giống truyện theo dõi, không tạo bảng thông báo. Tài khoản có thêm một mốc `activitySeenAt` (lần cuối mở chuông). Khi hỏi, server đếm đánh giá và bình luận của người khác trên truyện mình viết sau mốc đó. Viết một đánh giá hay bình luận không phải ghi thêm dòng nào, và không có thông báo nào bị sót hay phải dọn.
- **Đánh giá sửa lại** cũng tính là mới (theo `updatedAt`). Đánh giá, bình luận của chính mình trên truyện mình thì không tính.
- **Giao diện:** chuông tên "Thông báo", chấm đỏ thay cho số đếm. Mở chuông là coi như đã xem; mục mới vẫn được tô cho tới khi đóng.
- **Chưa có "thích":** site chưa có nút thích bài, nên chuông mới chỉ báo đánh giá và bình luận.

## 11aa. Truyện mới đăng, và hơn 100 chữ mới được công khai (12/12/2026)

- **Vấn đề:** người vừa đăng truyện không được ai thấy, và trên kệ có truyện công khai mà chưa có chữ nào (đăng trước khi có luật chương 1 ở mục 11t).
- **Truyện mới đăng:** bảng 6 truyện mới nhất do người dùng viết, ngay dưới "Tâm sự hôm nay" ở trang chủ. Lấy từ cùng bản kệ mà Khám phá đang giữ, nên không thêm truy vấn nào.
- **Luật 100 chữ** (lúc đầu 300, hạ xuống cùng ngày): server đếm chữ của mọi chương người đọc sẽ thấy; 100 trở xuống thì từ chối và báo đang có bao nhiêu chữ. Chỉ xét lúc chuyển sang công khai. Truyện đã công khai từ trước không tự bị ẩn, nhưng ngắn quá thì không vào bảng ở trang chủ.
- **Không làm đánh giá giả:** từng có ý tự chấm 4–5 sao cho truyện mới. Bỏ, vì người viết là người thật và sẽ tưởng có người đọc thật khen mình. Thay bằng chỗ đứng ở trang chủ để có người đọc thật.

## 11bb. Gỡ truyện tác giả nổi tiếng, gỡ Premium và credit (13/12/2026)

**Quyết định:** web không còn truyện của tác giả nổi tiếng, và không còn gì phải trả tiền.

**Truyện tác giả nổi tiếng** (555 truyện của Nguyễn Ngọc Tư, Nguyễn Nhật Ánh, Nguyễn Huy Thiệp,
Thạch Lam, cùng 31 video nhúng):
- **Ẩn, không xoá.** Một migration chuyển chúng sang riêng tư lúc deploy. Chữ, giọng đọc và tiến
  độ đọc còn nguyên. Xoá thì không lấy lại được, nên để thành một quyết định riêng.
- Ẩn ở database chứ không chỉ bỏ cái kệ: nếu chỉ bỏ kệ, link cũ, tìm bằng AI và "truyện liên
  quan" vẫn đưa người đọc tới đó.
- Kệ công khai được cache trong Redis, và migration không báo cho cache biết. Đổi tên khoá cache
  (v1 → v2) để bản cũ không được phục vụ thêm lần nào sau khi deploy. Cache của tìm bằng AI và
  "truyện liên quan" cũng vậy.
- Link cũ (`/tac-pham/…`, `?ke=tac-gia`) về trang Khám phá thay vì báo lỗi.

**Premium và credit:**
- Đếm trước khi gỡ: 0 đơn hàng, 0 giao dịch, 0 người có Premium, 0 truyện đặt giá. Không ai mất gì.
- Gỡ: mua Premium, webhook SePay, huy hiệu, chương trả phí, ví credit, endpoint phát credit cho
  dev, và ưu tiên hàng đợi cho Premium. Ai cũng có 3 lượt AI và 20 lần tìm bằng AI mỗi ngày.
- **Bảng và cột trong database còn lại, chưa xoá.** Lúc deploy, migration chạy khi API cũ vẫn đang
  phục vụ; xoá cột ngay thì API cũ lỗi cho tới khi bản mới lên. Cách đúng là hai lần deploy: lần
  này code thôi dùng, lần sau mới xoá cột.

## 11cc. Lượt xem thật, và thời gian khách ở lại (14/12/2026)

**Lượt xem:** 57 truyện (6 truyện đầu tiên, 51 tập Tâm sự) được gán sẵn tổng 31.035 lượt xem lúc
đưa lên, nên luôn chiếm đầu "Phổ biến nhất". Một migration trừ đúng số đã gán của từng truyện, còn
lại là lượt đếm thật. Script đưa truyện lên cũng thôi gán lượt xem, để chạy lại không sinh ra nữa.

**Vì sao khách nào cũng "1 phút":** trang chỉ báo "còn ở đây" lúc mở rồi mỗi phút một lần. Ai rời
trong phút đầu chỉ có một nhịp, dài 0 giây, mà giao diện làm tròn lên 1 phút. 184 trong 196 lượt
khách như vậy. Giờ báo thêm ở giây 10, giây 30 và **lúc rời trang** (`visibilitychange` +
`fetch keepalive`, vì request thường bị huỷ khi trang đóng). Dữ liệu cũ ghi "dưới 1 phút": chỉ
biết được đến vậy.

**Nghi có robot:** hơn nửa các lượt 0 giây cách nhau đúng khoảng 7 phút hoặc bội số của 7, mỗi lần
một mã mới. Người thật không đều như vậy. Trình duyệt tự khai là bị điều khiển
(`navigator.webdriver`) không được tính nữa.

**Bớt robot:**
- **Đếm:** chỉ tính là khách, và chỉ cộng lượt đọc, khi có người chạm vào trang (chuột, ngón tay,
  bàn phím; sự kiện do script tạo ra không tính) hoặc để trang trước mắt 10 giây. Không chặn ai.
  Đổi lại, người vào rồi thoát ngay cũng không được đếm.
- **Trừ robot cũ:** 370 trong 645 khách từ 2/12 tới 14/12 là robot: mã mới, mở một lần, không gửi gì
  thêm, và nằm trong một chuỗi từ 8 lượt cách đều nhau (ví dụ 15,4 phút một lượt suốt 24 giờ), hoặc
  từ 3 lượt trong cùng 5 giây. Thử với giờ ngẫu nhiên 12 lần, quy tắc chuỗi không bắt nhầm lượt nào.
  Chỉ **đánh dấu** (cột `robot`), không xoá; ai bị nhầm mà quay lại thì tự được tính lại.
- **robots.txt:** mời công cụ tìm kiếm, xin robot gom dữ liệu AI và công cụ SEO đừng vào. Đây là
  lời đề nghị, robot không nghe lời thì vẫn vào.
- **Cloudflare đứng trước web:** robot này giả làm Chrome và đổi trình duyệt mỗi lần, nên web không tự
  nhận ra để chặn. Cloudflare thấy robot trên hàng triệu web khác nên có cơ sở hơn, dù không chắc 100%.
- **Phải sửa cách lấy IP trước khi bật.** Qua Cloudflare, mọi kết nối đều đến từ Cloudflare, giới hạn lượt
  gọi sẽ gộp nhiều người làm một. Caddy giờ đọc `CF-Connecting-IP`, nhưng **chỉ tin khi kết nối đến từ
  dải IP của Cloudflare**, vì ai cũng tự viết được header đó. Cùng một cấu hình chạy đúng cả khi có và
  không có Cloudflare, nên bật tắt lúc nào cũng được.
- **Không dùng CAPTCHA cho mọi người:** làm phiền người đọc.
- **Đã bật (23/12/2026):** tắt DNSSEC ở Spaceship, chuyển nameserver sang Cloudflare, SSL Full (strict),
  mây cam cho `@` và `www` (`send` của email để xám). Bật Bot Fight Mode; chặn robot huấn luyện AI, vẫn
  cho robot tìm kiếm và AI làm việc thay một người.

## 11dd. Rời web là bớt số online ngay (14/12/2026)

- **Trước:** ai im 15 phút mới bị trừ, nên con số luôn cao hơn thật. **Giờ:** trang tự báo "đã rời", số giảm ngay.
- **Online = đang xem, hoặc đang nghe.** Trên điện thoại, web chỉ biết trang bị ẩn, không biết người dùng tắt hẳn
  hay sang app khác. Nên trang bị ẩn là rời, trừ khi audio còn phát (nghe lúc tắt màn hình là cách dùng chính).
  Audio dừng trong lúc ẩn thì cũng là rời; chờ 3 giây để khoảng nghỉ giữa hai chương không bị tính.
- **Ghi theo từng tab, đếm theo người:** `tài khoản#tab`. Nếu ghi theo người thì đóng điện thoại sẽ xoá luôn
  người đó dù máy tính vẫn đang mở.
- **3 phút là lưới an toàn** cho máy sập, hết pin, mất mạng: không ai kịp báo. Nhịp mỗi phút, lỡ 3 nhịp thì trừ.
- **Một lượt ghé vẫn gộp trong 15 phút:** chuyển app rồi quay lại không thành hai lượt. Hai khái niệm trước dùng
  chung một hằng số, giờ tách ra.
- **Admin báo nhịp mỗi 10 giây**, vì số online về theo nhịp của chính admin. Bảng tên tải lại khi số đó đổi,
  không tải đều mỗi 10 giây, để không kéo cả lịch sử từ database.

## 11ee. Giọng đọc phải đi trước người nghe ba chương (24/12/2026)

- **Triệu chứng:** nghe hết chương 1, sang chương 2 thì im lặng.
- **Đo:** server cần khoảng 1,45 giây để tạo 1 giây giọng Trúc Ly (đã trừ thời gian xếp hàng), tức là chậm hơn
  tốc độ nghe. Tạo trước đúng một chương, bắt đầu ở giây thứ 30, thì không bao giờ kịp.
- **Tạo sẵn 3 chương đầu, chỉ cho truyện có người mở** (có thành viên đang nghe dở, hoặc từ 12 lượt xem). Tạo đủ
  3.293 chương thì tốn thêm 5,3 GB, vượt mức 9 GB. Ban đầu định làm 3 chương đầu của mọi truyện, nhưng mất khoảng 7
  ngày laptop chạy liên tục, mà 1.166 trong 1.174 chương còn lại thuộc truyện chưa thành viên nào nghe.
  **Đánh đổi:** người đầu tiên nghe một truyện ít người biết có thể phải chờ vài phút; từ người thứ hai thì có sẵn.
- **Bấm nghe chương N là xếp hàng N+1, N+2, N+3**, ngay khi có tiếng, không đợi 30 giây. Ưu tiên ba bậc: người đang
  chờ, rồi chương sắp nghe, rồi truyện mới đăng.
- **Giới hạn còn lại:** server vẫn chậm hơn người nghe, nên nghe liền nhiều chương chưa ai nghe thì sẽ có lúc đuổi kịp.
- **Phần tạo sẵn chạy trên laptop, không qua hàng đợi của server** (`tools/vieneu/narrate-first.cmd`): để
  server trống cho người đang nghe. Laptop không nhanh hơn bao nhiêu (đo được 1,3 giây cho 1 giây giọng). Script không ghi `render_jobs`, vì bộ dọn trên server thấy dòng không có
  việc đi kèm sẽ tự xếp hàng lại. Dừng lúc nào cũng được, chạy lại thì làm tiếp phần thiếu.
- **Bài học:** "13–45 phút một chương" là thời gian từ lúc xin đến lúc xong, gồm cả xếp hàng. Lấy nó làm tốc độ máy
  thì sai gấp đôi. Muốn biết tốc độ phải tính từ lúc việc trước xong.

## 11ff. Chỉ còn một giọng: Trúc Ly (24/12/2026)

- **Vì sao bỏ Ngọc Huyền và Edge khỏi phần chọn giọng:** nhiều người từng phải chờ là do chọn Ngọc Huyền, giọng mới có
  55 chương làm sẵn. Mỗi giọng thêm vào là một bộ audio phải tạo lại từ đầu, mà máy tạo giọng là chỗ nghẽn.
- **Edge chỉ còn là dự phòng**, tự hiện khi máy tạo giọng Trúc Ly không chạy.
- **Chương đã có Trúc Ly thì luôn phát Trúc Ly**, dù yêu cầu ghi giọng nào. Nếu không, lúc máy tạo giọng khởi động lại,
  trang sẽ chuyển sang Edge và báo "chưa có giọng" cho những chương thật ra đã có sẵn.

## 11gg. Giọng đọc hỏng ba ngày mà không ai biết (27/12/2026)

- **Chuyện gì xảy ra:** từ 25/12 mọi lần tạo giọng trên server đều lỗi. Chương có sẵn audio vẫn nghe được, còn chương
  chưa có thì người dùng chờ từ 6 đến 22 phút rồi nhận lỗi. Hai người gặp phải, một người vừa đăng ký.
- **Nguyên nhân:** `requirements.txt` chỉ khoá phiên bản `vieneu`, còn `vieneu` tự xin "`tokenizers` từ 0.20 trở lên".
  Lúc server cài lại, bản mới nhất là 1.0, bản này đã bỏ hàm `encode` mà `vieneu` gọi. Code không đổi dòng nào mà vẫn hỏng.
- **Sửa:** khoá đúng phiên bản của cả 80 thư viện, lấy từ laptop vừa đọc xong 59 chương. Cài lại lúc nào cũng ra y như nhau.
- **Vì sao không có báo động:** kiểm tra sức khoẻ chỉ hỏi "model nạp xong chưa", nên máy tạo giọng vẫn báo khoẻ trong khi
  không đọc được chữ nào, và Edge không bao giờ được gọi vào thay. Giờ nó đọc thử một câu lúc khởi động; đọc không được
  thì báo hỏng và Edge thay vào.
- **Bài học:** kiểm tra sức khoẻ phải thử đúng việc người dùng cần, không chỉ thử xem tiến trình còn sống.

## 11hh. Thuê GPU theo giây để đọc truyện mới (27/12/2026)

- **Vấn đề:** truyện cũ có thể làm sẵn, còn truyện vừa viết thì người viết muốn nghe liền. Trong 30 ngày, 19 người bấm
  đọc 43 chương của chính họ và một nửa số lần phải chờ hơn 18 phút, vì server chỉ có CPU.
- **Các cách đã cân nhắc:** server có GPU chạy cả tháng tốn khoảng 640 USD cho một việc chỉ cần vài phút mỗi ngày.
  Google Cloud Run tự tắt nhưng có thể giữ máy thêm tới 10 phút sau mỗi lần dùng, phần đó cũng tính tiền.
- **Chọn Modal:** tính tiền từng giây, tự tắt sau 20 giây không có việc, tặng 30 USD mỗi tháng. Đặt mức dùng tối đa bằng
  đúng số được tặng, nên không thể bị trừ thẻ ngoài ý muốn.
- **Đo được:** một chương dài 7 phút 33 giây đọc xong trong 6,4 giây. Kể cả bật máy từ đầu là khoảng 31 giây, so với gần
  12 phút trên server.
- **Vấp phải:** lần thử đầu đứng chờ mãi vì hết card L4 trống. Giờ khai báo ba loại card theo thứ tự giá, loại này hết thì
  dùng loại kia.
- **Mã khoá đúng mà vẫn bị từ chối:** Modal bắt cho phép từng mã ở từng môi trường, mã mới tạo thì chưa được phép ở đâu cả.
  Mất gần một tiếng vì cứ nghĩ là dán sai. Bài học: xem mã có quyền gì trước khi bắt người khác tạo lại mã.
- **Đo trên web thật:** 37 giây một chương khi GPU phải bật từ đầu, khoảng 15 đến 20 giây khi nó đang bật sẵn.
- **Khi GPU hỏng hoặc hết tiền tháng:** server tự đọc như trước, và 10 phút sau mới thử lại GPU. Cùng một giọng, cùng một
  bản model, nên file làm ở đâu cũng dùng chung được.
- **Bảo mật:** máy thuê chỉ nhận chữ và trả audio, không có mật khẩu database hay kho lưu trữ. Không có khoá thì bị từ chối.

## 11ii. Gõ đúng tên truyện mà nó đứng thứ ba (27/12/2026)

- **Lỗi thấy được:** ở kệ "Tất cả", gõ đúng tên "Hồi Kết Cho Kẻ Phản Bội" thì hai truyện không liên quan hiện trước. Trên
  điện thoại mỗi hàng có hai bìa, nên truyện cần tìm nằm ngoài màn hình và trông như tìm không ra.
- **Nguyên nhân:** kết quả chỉ xếp theo lượt xem, và chữ khớp ở đâu cũng tính, kể cả rải rác trong phần giới thiệu.
- **Sửa:** xếp theo độ khớp trước, lượt xem sau: đúng tên, rồi tên có cụm đó, rồi tên có đủ chữ, rồi tác giả, cuối cùng mới
  tới phần giới thiệu. Chữ phải khớp từ đầu chữ, nên "ho" không còn khớp với "cho". Thử tên của cả 775 truyện, truyện nào
  cũng ra đầu tiên.
- **Lỗi thứ hai:** gõ chữ đầu tiên thì truyện nổi bật ở đầu trang biến mất, trang ngắn lại và ô tìm kiếm nhảy lên. Chrome tự
  bù vị trí nên không thấy lỗi; trình duyệt không tự bù thì bị. Giờ truyện nổi bật đứng yên trong lúc tìm.

## 11jj. Trang của tác giả quên mất chỗ đang nghe (28/12/2026)

- **Phát hiện từ dữ liệu:** một tác giả mới nghe chương dài 18 phút của chính mình, nhưng bảng lưu chỗ nghe không có dòng nào.
  Xem lại cả bảng thì chưa tác giả nào có dòng cho truyện riêng tư của mình. Lý do: trang đọc có lưu, còn trình phát ở trang
  tác giả là một phần code khác và chưa bao giờ lưu.
- **Sửa:** dùng chung một chỗ ghi với trang đọc, nên nghe dở ở trang này thì mở trang kia hoặc máy khác vẫn tiếp đúng chỗ. Nút
  chính đổi thành "Nghe tiếp chương 2 từ 1:15", bên cạnh có "Nghe từ đầu".
- **Ba lỗi cũ lộ ra khi thử:** đổi tốc độ là phát lại từ 0:00; nghe cả truyện khi còn chương đang tạo thì cứ 3 giây lại về 0:00;
  bấm "Đóng" thì thanh phát mất nhưng tiếng vẫn chạy. Hai lỗi đầu cùng một gốc: file được nạp lại mỗi khi danh sách chương hay
  tốc độ đổi. Giờ chỉ nạp khi đổi chương hoặc đổi file.
- **Cách thử:** chạy code cũ trước để thấy lỗi thật, sửa xong chạy lại trong Chrome ẩn với API giả, không đụng dữ liệu thật.

## 11kk. Danh sách nhạc nền thêm được mà không cần deploy (28/12/2026)

- **Codex viết:** các bài thêm sau nằm trong bảng `background_music_tracks`, trình phát hỏi qua API rồi gộp với 17 bài có sẵn trong
  code. API hỏng thì 17 bài đó vẫn dùng được.
- **Hai bài đầu tiên mới có tên, chưa có file nhạc**, nên hiện mờ và ghi "chờ file audio". Có file thì chỉ cần điền địa chỉ vào
  bảng. Mỗi bài cần thêm một bản nhỏ tiếng cho iPhone, vì iPhone không cho trang web chỉnh âm lượng.
- **Claude soát lại trước khi đẩy:** trên điện thoại, tên bài dài làm ô chọn nhạc đẩy ba khung giới thiệu tràn khỏi mép phải. Sửa
  bằng cách cho cột lưới được phép co lại.
- **30/12/2026:** hai bài đã có file, kèm bản nhỏ tiếng cho iPhone. Chỉ sửa dữ liệu trong bảng là web thật có nhạc ngay, không cần
  sửa code hay deploy, đúng như mục đích ban đầu. Đã thử trên web thật bằng Chrome giả lập PC và iPhone.

## 11ll. "Đề xuất": cho truyện mới một chỗ để được thấy (29/12/2026)

- **Số liệu:** truyện công khai của thành viên mỗi truyện chỉ có 0 đến 1 lượt xem. Xếp theo lượt xem thì truyện mới nằm dưới hơn
  500 truyện khác, không ai thấy nên không bao giờ có lượt xem để leo lên.
- **Sửa:** thêm kiểu xếp "Đề xuất" ở kệ "Tất cả" và "Truyện trên Nhịp Bút". Thẻ thứ 2 rồi cứ cách 3 thẻ là một truyện thành viên
  mới đăng, mới nhất trước; còn lại là truyện nhiều lượt xem nhất. Trên điện thoại, hàng đầu tiên đã có một truyện mới.
- **Chi tiết:** truyện dưới 100 chữ không được xếp chỗ riêng. Khi đang tìm kiếm, truyện khớp nhất vẫn đứng đầu. Truyện của thành
  viên vẫn chỉ hiện đánh giá thật.
- **Câu báo lỗi:** mất mạng trước đây hiện "Failed to fetch"; server đang khởi động lại thì có thể không hiện gì. Giờ cả hai đều
  có câu tiếng Việt, đặt ở một chỗ (`lib/net.ts`) cho mọi lệnh gọi.
- **30/12/2026, thành mặc định:** "Đề xuất" là kiểu xếp mở sẵn ở "Tất cả" và "Truyện trên Nhịp Bút", vì ít ai tự bấm vào bộ lọc.
  "Truyện Trung" và "Tâm sự" không có truyện thành viên nên vẫn mở bằng "Phổ biến nhất". Truyện nổi bật ở đầu trang trước đây chỉ
  hiện khi xếp theo phổ biến, nên phải cho hiện cả ở "Đề xuất", nếu không nó sẽ biến mất.

## 11mm. Mời chấm sao đúng lúc vừa nghe xong (30/12/2026)

- **Số liệu:** cả web chưa có đánh giá thật nào. Chỗ chấm sao chỉ nằm ở trang giới thiệu truyện, còn người nghe thì ở trang
  chương, nên nghe xong không thấy nó.
- **Sửa:** nghe hết một chương thì cuối màn hình hiện "Nghe hết chương rồi. Bạn thấy truyện này thế nào?" kèm 5 sao. Dùng lại
  đúng ô chấm sao cũ, nên luật không đổi: phải nghe rồi mới được chấm, tác giả không tự chấm truyện của mình.
- **Không làm phiền:** không hiện khi sắp tự chuyển sang chương sau, khi đã chấm rồi, hoặc khi đã bấm "Để sau" trong lần ghé này.
- **Khách chưa đăng nhập:** đăng nhập Google rời khỏi trang rồi quay lại trang mới, nên số sao vừa bấm bị mất. Giờ số sao được
  giữ trong tab 15 phút và tự gửi khi quay lại.
- **Trường hợp khó:** nghe hết chương cuối thì truyện bị bỏ khỏi danh sách đang nghe, nên server tưởng khách chưa nghe. Trình phát
  gửi kèm chương vừa nghe để server ghi nhận trước khi chấm.

## 11nn. Gửi link trang chủ thì hiện ảnh phòng họp (30/12/2026)

- **Lỗi thấy được:** gửi nhipbut.com cho bạn bè thì khung xem trước hiện ảnh một phòng họp, trông như web của công ty nào đó.
- **Nguyên nhân:** chỉ trang của từng truyện có khai báo ảnh chia sẻ. Trang chủ thì không, nên app nhắn tin tự lấy ảnh đầu tiên
  trên trang, là bìa truyện "Phòng Họp Có Mười Một Bóng Người".
- **Sửa:** khai báo ảnh logo cho cả web. Truyện có bìa vẫn dùng bìa của nó, truyện chưa có bìa thì dùng logo. Logo nằm giữa ảnh
  1200x630 để app nào cắt vuông cũng không mất.
- **Chi tiết dễ sai:** app cần địa chỉ ảnh đầy đủ. Có trang được tạo sẵn lúc build, khi đó chưa có biến `SITE_URL`, nên địa chỉ
  thật được dùng làm mặc định thay cho localhost.

## 11oo. Hai bài piano nhỏ hơn các bài khác (30/12/2026)

- **Đo được:** "Bóng lá rơi" (bài mặc định) ở -9,5 LUFS, "Thằng Điên" -15,1 và "Âm Thầm Bên Em" -16,5. Cùng phát ở mức 15% nên
  hai bài này nghe nhỏ hẳn dưới giọng đọc.
- **Sửa ở trình phát, không sửa file nhạc:** nốt to nhất trong file đã sát mức tối đa, khuếch đại file sẽ bị rè. Trình phát chỉ
  dùng 15% âm lượng nên còn dư chỗ: đặt riêng 29% và 34% cho hai bài, ra ngang "Bóng lá rơi".
- **iPhone** không cho trang web chỉnh âm lượng nên cần file nhỏ tiếng làm sẵn. Trình duyệt nhớ file đó một năm, chép đè thì máy cũ
  vẫn nghe bản nhỏ, nên mức âm lượng nằm luôn trong địa chỉ (`quiet-29/`, `quiet-34/`).
- **Script tạo bản iPhone** trước đây chỉ đọc 17 bài trong code, giờ đọc cả bài trong bảng và lấy mức âm lượng từ cùng một chỗ
  với trình phát.
- **"Asphyxia" (-15,4) và "Shiverr" (-14,0)** cũng nhỏ gần như vậy, lộ ra khi đo cả 19 bài. Nâng lên 30% và 25% theo cùng cách.

## 11pp. Sang truyện khác thì nhạc nền bắt đầu lại (30/12/2026)

- **Lỗi:** nghe truyện A tới giây 40 của bài nhạc rồi mở truyện B, nhạc phát tiếp từ giây 40.
- **Nguyên nhân:** trình phát nhạc nằm ở khung chung của web để sang chương sau nhạc không bị ngắt. Nó chỉ biết "có truyện đang
  đọc", không biết là truyện nào.
- **Sửa:** mỗi lần giọng đọc bắt đầu, nhạc xem mã truyện trên địa chỉ trang. Khác truyện lần trước thì tua về đầu và vào nhẹ dần.
  Tạm dừng hoặc sang chương khác trong cùng truyện thì vẫn phát tiếp.
- **Kiểm tra:** chạy cùng một bài thử trên web thật (bản cũ, lỗi hiện ra) và trên bản mới (hết lỗi), kể cả khi đổi truyện trong
  vài giây, lúc nhạc cũ còn chưa kịp tắt.

## 11qq. Cắt 6 giây im lặng đầu bài "Thằng Điên" (30/12/2026)

- **Đo được:** file gốc có đúng 7 giây im lặng rồi mới tới nốt đầu, nên giọng đọc chạy một lúc mới nghe thấy nhạc.
- **Cắt 6 giây, chừa 1 giây:** trên PC nhạc vào nhẹ dần trong 1,2 giây, cắt sát quá thì nốt đầu bị mất tiếng.
- **Cắt file chứ không cho trình phát nhảy tới giây 6:** bài nhạc tự lặp lại, mỗi lần lặp sẽ lại gặp đoạn im lặng. File trên PC
  chỉ bỏ phần đầu, không nén lại nên chất lượng giữ nguyên.
- **Số giây cắt nằm trong code** cạnh mức âm lượng, và nằm trong địa chỉ file (`cut-6/`). Đổi số rồi chạy lại script là có file
  mới ở địa chỉ mới, không vướng bản cũ trình duyệt đang nhớ. File gốc và dữ liệu trong bảng không bị đụng tới.

## 11rr. Bật GPU sẵn khi có người đang viết (31/12/2026)

- **Vấn đề:** một người mới viết xong, bấm tạo giọng đọc, đợi 13 giây rồi thoát. 21 giây sau thì giọng đọc xong. Phần lớn
  thời gian đó là GPU khởi động, không phải đọc.
- **Cách làm:** web báo cho server lúc mở ô viết và lúc bấm lưu chương, server gửi cho GPU một yêu cầu không có chữ. GPU phải
  bật lên mới trả lời được "không có chữ", rồi ở lại thêm một lúc. Không phải sửa hay cài lại gì bên máy GPU.
- **Vì sao hai lúc đó:** nhiều người dán cả chương vào rồi bấm nghe trong vòng nửa phút, nên mở trang là phải bật. Người gõ lâu
  thì GPU đã tắt lại, nên bật lần nữa lúc lưu, vì họ bấm nghe sau đó 3 đến 17 giây.
- **Không để GPU chạy suốt lúc viết:** mỗi lượt viết 30 phút thì khoảng 20 USD một tháng, mà gần như không nhanh hơn.
- **Đo trên GPU thật, cùng một chương 170 giây:** tắt hẳn 17,6 giây; bật trước 30 giây còn 3,4 giây; bật trước 10 giây còn 6 giây.
  Lần đo đầu cho số sai vì laptop đang build web cùng lúc và GPU chưa kịp tắt. Phải chờ nó tắt hẳn rồi mới đo lại.
- **Tiền:** khoảng 2 xu Mỹ mỗi lần bật. Cấu hình là tắt sau 20 giây, thực tế nó ở lại 40 đến 50 giây. Với lượng người viết hiện
  giờ là 1 đến 3 USD một tháng.
- **Chặn trên:** mỗi người 20 lần một ngày, cả site 300 lần một tháng (khoảng 5 USD). GPU đang chạy thì không bật và không đếm.
  Không đếm được thì không bật. Khách chưa đăng nhập không bật được.
- **Hỏng cũng không sao:** bật không được thì bài vẫn lưu, giọng đọc vẫn làm như trước, chỉ là đợi lâu hơn.

## 12. Làm việc với hai AI agent trong cùng một repo

Claude Code và Codex sửa code song song trong cùng thư mục.

**Quy tắc đặt ra:**
- Mỗi agent chỉ commit phần mình viết. Nếu một file có thay đổi của cả hai, chỉ commit
  phần của mình: lấy bản HEAD, áp đúng phần sửa của mình, rồi đưa vào staging bằng
  `git hash-object` và `git update-index`, không đụng phần của agent kia.
- Không tắt tiến trình của agent khác. Khi cần dừng việc nó đang làm thì dùng thao tác
  đảo ngược được (ví dụ tạm dừng hàng đợi).
- Agent phụ không được giao việc nhạy cảm: bảo mật, thanh toán, xoá dữ liệu.
- Trước mỗi lần push, quét toàn bộ commit tìm mật khẩu và khoá API. Mật khẩu chỉ nằm
  trong `.env`, không bao giờ dán vào chat.

**Bài học:** build lại thư mục `dist` trong lúc một tiến trình đang chạy từ chính thư mục
đó sẽ làm nó sập. Giờ trước khi build luôn kiểm tra ai đang chạy.

## 13. Số liệu thật và số liệu demo

- **Sao đánh giá là thật**: người đọc chấm 1–5 sao, phải đọc ít nhất một chương mới được
  chấm, đủ 5 lượt mới hiện điểm trung bình. Số đếm và tổng sao lưu ngay trên dòng truyện,
  cập nhật trong cùng transaction với lượt chấm, nên danh sách không phải cộng lại mỗi lần.
- **Chế độ demo** (bật khi chạy dev, tắt ở production): truyện chưa đủ lượt chấm hiện một số
  sao giả cố định, tính từ hash của id, để xem bố cục. Không bao giờ hiện sao giả cho tác
  phẩm của tác giả thật. Lý do: sao giả tới tay người dùng thật là nói sai về truyện, và
  đánh giá giả là trái luật ở nhiều nơi.
- Admin chấm được mọi truyện, vì 1.111 truyện mẫu đứng tên tài khoản admin.

## 14. Hỏi đáp phỏng vấn

**"Project có dùng RAG không?"**
Có từng dùng, rồi gỡ, và nói được vì sao.
- *RAG* = lấy đoạn văn liên quan (Retrieval), nhét vào prompt, để LLM sinh câu trả lời dựa
  trên đó (Augmented Generation).
- *Bản cũ:* "AI viết tiếp" cắt từng chương thành đoạn, tạo embedding, lấy các đoạn giống
  nhất đưa vào prompt. Đã gỡ: model nhận được cả truyện trong prompt nên các đoạn lấy thêm
  gần như không giúp gì, còn việc tạo embedding cho mọi chương thì tiêu hạn mức Gemini của
  người đọc (mục 7, 7b).
- *Bây giờ:* **Tìm bằng AI** là dạng gần RAG nhất: LLM đọc câu người dùng gõ thành bộ lọc,
  tìm ứng viên bằng vector + từ khoá (hybrid search, gộp bằng RRF), rồi đưa ứng viên cho LLM
  viết một câu "vì sao hợp". LLM chỉ diễn giải kết quả đã tìm, không tự bịa truyện.
- *Truyện tương tự* **không phải RAG**: chỉ là tìm vector gần nhất (pgvector, `<=>` cosine),
  không gọi LLM. Embedding đã có sẵn từ lúc viết thẻ cho tìm kiếm, nên chi phí bằng 0.

**"Vector search khác full-text search thế nào, sao dùng cả hai?"**
Vector hiểu nghĩa ("chồng phản bội" gần với "ngoại tình") nhưng hay bỏ sót từ hiếm, cụ thể
("tiệm nail", "bé ba"). Full-text bắt đúng chữ nhưng không hiểu đồng nghĩa. Dùng cả hai rồi
gộp bằng *reciprocal rank fusion*: cộng `1/(60 + hạng)` từ mỗi danh sách. Gộp theo hạng
thay vì theo điểm, vì khoảng cách cosine và `ts_rank` không cùng thang đo.

**"Làm sao để một truyện 1 lượt 5 sao không đứng trên truyện 40 lượt 4,7?"**
Trung bình Bayes: coi như mỗi truyện có sẵn 10 lượt chấm ở mức trung bình toàn site.
Ít lượt thì điểm bị kéo về mức trung bình, nhiều lượt thì điểm thật mới hiện rõ.

**"Hệ thống chậm thì bạn tìm nguyên nhân thế nào?"** (mục 7e)
Đo trước, không đoán. API danh sách truyện mất 10–15 giây. Tách ra đo: một lần ping database
mất 215 ms (database ở Singapore, máy chủ ở Mỹ); đọc 1.111 truyện mất 2 giây, thêm phần
join mất 4 giây; kết quả nặng 1,75 MB. Danh sách giống nhau với mọi người xem, nên cache.
Chọn *stale-while-revalidate*: luôn trả bản đã lưu ngay, làm mới ngầm khi có thay đổi. Xử lý
race: một thay đổi xảy ra đúng lúc đang dựng lại thì dựng lại lần nữa (đếm "thế hệ"). Kết quả
0,06 giây. Có unit test cho đúng tình huống race đó.

**"Thông báo chương mới cho người theo dõi: làm sao scale?"**
Không tạo thông báo cho từng người (fan-out on write). "Có chương mới" là phép so sánh số
chương hiện có với số chương người đó đã xem, tính lúc họ mở chuông (fan-out on read). Đăng
chương mới không tốn thêm gì dù truyện có 100.000 người theo dõi. Đánh đổi: không có push
notification; muốn có thì thêm hàng đợi gửi sau, nhưng nguồn sự thật vẫn là phép so sánh.

**"Đồng bộ vị trí nghe giữa hai thiết bị, xung đột thì sao?"**
Mới nhất thắng, theo thời điểm người nghe thật sự ở đó (đồng hồ thiết bị), quyết định ngay
trong câu `INSERT ... ON CONFLICT DO UPDATE ... WHERE cũ <= mới`, nên hai thiết bị ghi cùng
lúc không đè nhau. Đồng hồ thiết bị không được vượt quá giờ máy chủ: một điện thoại để sai
giờ sang năm sau sẽ không chiếm vị trí mãi mãi. Thiết bị lưu cục bộ trước, nên chưa đăng
nhập hay mất mạng vẫn chạy.

**"Bảo mật: nếu bị tấn công thì sao?"** (mục 7d, 7e)
Điểm yếu thật thường nằm ở cấu hình deploy, không phải code. Ví dụ ở đây: `.env.example`
để sẵn chế độ dev (ai vào cũng thành tài khoản dev), nên API được sửa để **từ chối khởi
động** ở production nếu còn cấu hình đó. Những chỗ khác: mật khẩu băm argon2id; đăng nhập
sai luôn trả cùng một câu; giới hạn số lần sai; token trong link email chỉ lưu bản băm và chỉ
dùng một lần; refresh token trong cookie httpOnly có xoay vòng; truyện riêng tư trả 404 chứ
không phải 403; bình luận là chữ thuần và lọc ký tự đảo chiều văn bản; giới hạn tạo tài khoản
để không ai tạo hàng loạt ăn lượt AI miễn phí.

**"Kiểm thử thế nào?"**
Logic thuần (tính điểm tìm kiếm, cache, rate limit, xác thực) có unit test với dữ liệu giả.
Phần là SQL thật (ghi đè theo thời gian, phân trang, pgvector) có test tích hợp chạy trên
một Postgres thử dựng riêng; script từ chối chạy nếu địa chỉ database không phải localhost,
để không bao giờ lỡ chạy lên database thật. Giao diện được thử bằng tay trên trình duyệt.

**"Chuyển chương khi đang nghe bị khựng: tìm và sửa thế nào?"**
Đo trên trình duyệt, không đoán. Từ lúc sang chương mới đến lúc có tiếng mất 4,6 giây: trang
chương mới hỏi lại API truyện (1,3 s), rồi cả nhánh (2,2 s), rồi danh sách audio, nối đuôi
nhau, dù chẳng có gì thay đổi giữa chương 3 và chương 4. Nếu chương sau chưa có giọng thì
thêm 1–4 phút chờ tạo giọng (Edge đọc nhanh hơn thời gian thật khoảng 3–4 lần).
- *Cache theo tab* cho ba lượt đọc đó (5 phút, theo từng người dùng vì chương bị khoá phụ thuộc
  người xem). Lần đầu làm, cache bị xoá bởi *mọi* lệnh ghi, kể cả lệnh lưu vị trí nghe mỗi 15
  giây, nên vô dụng; đo lại mới thấy. Sửa: chỉ xoá phần bị ảnh hưởng (tạo giọng chỉ xoá danh
  sách audio của nhánh đó). Trang soạn truyện luôn đọc mới vì sửa cộng tác không đi qua POST.
- *Chuẩn bị trước*: nghe được 30 giây thì tạo sẵn giọng chương sau và tải sẵn dữ liệu trang
  của nó. Server vốn đã tạo trước một chương, nhưng chỉ khi người nghe bấm tạo giọng; chương
  đã có giọng thì không ai gọi server, nên trường hợp phổ biến nhất lại không được chuẩn bị.
  Đợi 30 giây vì lúc đó người ta đang nghe thật, không phải bấm thử.
- Kết quả: 4,6 s xuống 0,36 s. Server gộp yêu cầu trùng theo khoá `audio:{chương}:{giọng}`,
  nên người nghe tới nơi khi bản tạo trước còn đang chạy cũng không tạo trùng.

**"Thêm giọng đọc tự chạy (self-hosted) thế nào, gặp lỗi gì?"**
Người dùng muốn thêm giọng nữ miền Bắc. Edge chỉ có một giọng nữ tiếng Việt. Đã thử FPT.AI
(phải đăng ký và bật dịch vụ, bỏ). Chọn VieNeu-TTS v3 Turbo: giấy phép Apache 2.0, các giọng
có sẵn (Trúc Ly, Ngọc Huyền) được người thật đồng ý cho dùng, chạy được trên CPU. Đo trên
laptop (i5 4 nhân): nhanh hơn thời gian thật khoảng 1,3 lần, so với Edge khoảng 3,7 lần.
- *Kiến trúc:* model nằm trong một tiến trình Python chạy thường trực trên cùng máy
  (`tools/vieneu/sidecar.py`), API Node gọi qua HTTP nội bộ. Vì API viết bằng Node, không chạy
  model Python trực tiếp được, và nạp model mỗi lần thì tốn thời gian.
- *Lỗi 1:* gửi nguyên chương thì một yêu cầu chiếm model 8 phút; chương ngắn người đọc vừa
  bấm phải chờ sau chương tạo trước của người khác. Sửa: cắt thành đoạn khoảng 1.200 ký tự,
  các chương xen nhau theo từng đoạn. Chương ngắn còn chờ 50 giây thay vì 7,5 phút.
- *Lỗi 2:* kết quả hay bị mất giữa đường (ECONNRESET, "terminated"). Tách từng giả thuyết và
  đo: giữ kết nối lâu thì bị cắt, nên đổi sang gửi việc rồi hỏi kết quả; vẫn lỗi; thêm
  `Connection: close`, vẫn lỗi; viết script Node riêng thì thấy cứ 2 lần hỏng 1, kể cả với
  JSON vài byte. Kết luận: `http.server` có sẵn của Python không hợp. Chuyển sang uvicorn thì
  3/3 lần thành công, chương 12.000 ký tự xong sau 6 phút 47 giây. Vẫn giữ thiết kế chịu
  lỗi: kết quả chỉ xoá khi API báo đã nhận đủ, tải hỏng thì tải lại.
- *Bài học:* khi lỗi lúc có lúc không, viết một bản dựng lại nhỏ nhất rồi đổi từng thứ một,
  thay vì sửa theo giả thuyết đầu tiên.

**"Bạn dùng AI để code thế nào?"** (mục 12)
Tự quyết định kiến trúc, phạm vi và đánh đổi; AI viết phần lớn code. Bài học thật: một lần
AI tự mở rộng phạm vi (làm trang Xếp hạng riêng khi chỉ cần bộ lọc sắp xếp), và một lần hai
agent cùng sửa một file. Từ đó: hỏi rõ phạm vi trước khi xây; mỗi agent chỉ commit đúng phần
của mình.

**"Làm sao bạn biết có bao nhiêu người dùng?"** (mục 11s)
Tự đo bằng heartbeat, không dùng Google Analytics.
- *Heartbeat:* trang đang mở gửi một nhịp mỗi phút. Redis lưu lần nhịp cuối của từng người
  trong một sorted set. Rời trang thì trang báo ngay và bị trừ ngay; ai không
  kịp báo (máy sập, mất mạng) thì bị trừ sau 3 phút (mục 11dd).
- *Ai là một người:* người đã đăng nhập tính theo tài khoản, dù mở nhiều máy. Khách tính
  theo một id ngẫu nhiên do trình duyệt giữ, không lưu IP hay trang đã xem. Khi khách đăng
  nhập thì id đó gộp vào tài khoản, không bị đếm hai lần.
- *Tổng số người:* nhịp đầu tiên trong ngày (giờ Việt Nam) của mỗi người mới ghi vào
  database. Các nhịp khác chỉ ở Redis, nên database không phải ghi mỗi phút. Từ đó tính được
  người mới, người quay lại, số người mỗi ngày.
- *Người quay lại, kể cả khách:* ô "Người dùng quay lại" ban đầu chỉ tính tài khoản (có phiên đăng
  nhập vào 2 ngày khác nhau). Thêm hàng "Trong đó đã quay lại" vào bảng số người: ai có ngày ghé
  gần nhất sau ngày ghé đầu tiên. Không cần lưu thêm gì, vì bảng visitors đã có hai mốc đó. Ngày
  tính theo giờ Việt Nam bằng cột UTC + 7 giờ. Lúc làm phát hiện truy vấn cũ viết
  `AT TIME ZONE` trên cột không có múi giờ, nên ngày bị lệch, sửa luôn.
- *Mục tiêu đổi từ 20 thành 100:* ô lớn đầu trang quản trị giờ là tổng số người quay lại từ trước tới nay, cả khách lẫn tài khoản, trên mục tiêu 100. Trước đó là tài khoản đăng nhập 2 ngày trong 30 ngày, trên 20.
- *"Quay lại" không còn xét ngày (12/12/2026, theo yêu cầu):* chỉ cần tắt trang rồi mở lại là tính. Tab mới mở thì nhịp đầu tiên gửi `fresh` (dựa vào sessionStorage, nên tải lại trang không tính), server cộng `visits` của người đó; `visits >= 2` là đã quay lại. Ai đã quay lại theo cách tính cũ (ngày khác) được đặt sẵn `visits = 2`. Đánh đổi: mở thêm một tab cũng tính là một lần vào.
- *Giờ vào/ra của khách chưa đăng nhập (12/12/2026, theo yêu cầu):* admin muốn biết khách ở lại bao lâu. Không dùng IP: trang chính sách đã hứa không lưu IP, và nhiều người chung một IP (wifi, 4G) nên IP cũng không phân biệt được người. Dùng mã ngẫu nhiên trình duyệt vốn đã giữ để đếm lượt; bảng `guest_visits` ghi lúc mở và lúc vắng 15 phút, giống bảng `visits` của tài khoản. Trong trang quản trị khách hiện là "Khách #3FA2" (4 ký tự đầu của mã). Đăng nhập thì lượt khách đóng lại, lượt của tài khoản bắt đầu. Đánh đổi: cùng một người trên hai trình duyệt là hai khách; xoá dữ liệu trình duyệt thì thành khách mới. Trang chính sách được sửa cho đúng.
- *Lịch sử từng lượt:* với người đã đăng nhập, mỗi lượt vào ghi một dòng (giờ vào, giờ rời)
  khi người đó vắng đủ 15 phút. Hai tiến trình API cùng đóng một lượt thì chỉ một bên ghi.
- *Lọc nhiễu:* bỏ bot theo User-Agent (crawler, headless, link preview). Mỗi IP tối đa 300
  khách mới một ngày, để một script không thổi phồng con số. Admin không tính là người quay
  lại.
- *Giới hạn, nói thẳng:* khách xoá dữ liệu trình duyệt hoặc đổi máy thì bị đếm thành người
  mới. Số online trên trang công khai là số demo; số thật chỉ admin xem được (mục 13).

---

## Trạng thái (17/11/2026)

**Đã xong và đã push (nhánh `auth`):** mọi thứ ở các mục trên.

**Quyết định về bản quyền:** repo để public nhưng **không chứa văn bản truyện nhập**
(truyện Trung, tác giả nổi tiếng): thư mục đó nằm trong `.gitignore`, chỉ có trong database.
Lịch sử git đã được làm sạch trước lần push đầu.

**Còn lại:**
- Merge `auth` vào `main`.
- Thuê máy chủ, mua tên miền, deploy; thêm tên miền vào Resend để gửi mail cho mọi người.
- Sao lưu database hằng đêm (Supabase bản free không cho tải bản sao lưu về).
- Codex đang gỡ watermark ảnh bìa truyện Trung: 150/500 xong, chưa commit.
- Bật xác minh 2 bước cho tài khoản Google admin.

**Để khi có người dùng thật:** [production-later.md](production-later.md).
