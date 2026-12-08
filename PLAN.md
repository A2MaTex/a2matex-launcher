# Kế hoạch điều khiển, theo dõi và gia hạn Product Run trong Launcher

[Checklist triển khai theo stage](#7-checklist-triển-khai-theo-stage) bắt đầu từ Stage 00. Các mục 1–6 mô tả hợp đồng và hành vi để đối chiếu khi làm từng stage.

## 1. Phạm vi và hợp đồng hiện tại

- **Điều khiển cả nhóm thiết bị.** Mỗi lần nhấn Pause, Resume hoặc Cancel gửi một lệnh cho `runGroupId`. Runtime điều phối các thiết bị thuộc nhóm và báo trạng thái từng thiết bị. Một thiết bị thất bại có thể kết thúc riêng trong khi các thiết bị còn lại tiếp tục.
- **Theo dõi theo thiết bị.** Hiển thị các thông điệp kết quả bước mà publisher đã cấu hình trong gói Product, kèm thiết bị, thời gian và kết quả `SUCCESS` hoặc `FAILURE`. Product SSE chỉ công khai các thông điệp này. Bước thiếu cấu hình có thể chạy mà không có dòng thông điệp. API không cung cấp tên/ID bước, vị trí bước hiện tại, lần retry, output hay log kỹ thuật. Không cần nhật ký đầy đủ cho mọi bước, chỉ cần in ra thông điệp kết quả kèm thời gian và kết quả theo thiết bị.
- **Gia hạn quyền thực thi đang còn hiệu lực.** Electron main xin lease kế tiếp từ Backend rồi nộp lease đó cho Runtime. Lịch gia hạn tiếp tục khi người dùng Pause, thu nhỏ cửa sổ hoặc tải lại giao diện. Sau hard expiry, bản hiện tại hiển thị hết hạn và cho Cancel. Khôi phục cùng lượt chạy bằng session mới phụ thuộc Backend và Runtime J14.

Tài liệu chính gồm [Product SSE §7](../a2matex-docs/components/a2matex-runtime/integration/runtime_product_execution.md#7-observe-one-safe-product-stream), [Pause, Resume and Cancel](../a2matex-docs/components/a2matex-runtime/integration/launcher.md#pause-resume-and-cancel), [Renew permission in main §8](../a2matex-docs/components/a2matex-runtime/integration/runtime_product_execution.md#8-renew-permission-in-main) và [Áp dụng lease mới vào Runtime](../a2matex-docs/components/a2matex-runtime/integration/launcher.md#apply-a-renewed-grant-to-runtime).

Checkout `a2matex-docs` hiện chưa có đề mục mang đúng tên `Reauthorize an expired live Product run`. Phần J14 dưới đây dựa trên [J1 §4.1](../a2matex-docs/components/a2matex-runtime/j_protected_execution/j1_production_contracts.md#41-prepare-a-session-and-establish-identity-before-admission), [J1 §5.2](../a2matex-docs/components/a2matex-runtime/j_protected_execution/j1_production_contracts.md#52-issue-initial-or-fresh-session-authorization), [J1 §7](../a2matex-docs/components/a2matex-runtime/j_protected_execution/j1_production_contracts.md#7-renewal-expiry-reauthorization-and-ram-ownership) và [các bước 28–32 của Phase J](../a2matex-docs/phase_j_implementation.md#implementation-sequence).

## 2. Phần dùng lại và thay đổi nền tảng

- `src/main/services/runtime/product-run-service.mjs` đã điều phối prepare → authorize → start, xử lý start chưa rõ kết quả và giữ chỗ cho package. Hiện run được gắn với `WebContents` và hash của access token. Giữ xác nhận start gắn với cửa sổ gửi yêu cầu. Chuyển quyền sở hữu lượt chạy đã gửi sang phiên tài khoản có danh tính ổn định trong main, kết hợp `runGroupId` và định danh thế hệ process Runtime. Việc đổi access token cùng tài khoản hoặc reload renderer vẫn giữ monitor và quyền điều khiển. Logout/đổi tài khoản hủy quyền truy cập vào view cũ và chặn mọi phản hồi cũ đến muộn.
- `runtime-session.mjs` đã kiểm tra loopback và gắn local Bearer. Mở rộng cho authenticated `GET /runtime-info`, `GET /product-runs/active`, action, authorization GET, local renewal và streaming GET. Giữ HTTP JSON có giới hạn kích thước và timeout. Dùng transport riêng cho body SSE, với timeout mở kết nối và watchdog heartbeat, để timeout của request JSON không cắt stream đang chạy. Mỗi mutation giữ đúng process đã probe. Khi tái kết nối, kiểm tra lại process và credential trước khi dùng cursor hay gửi lại intent.
- `managed-runtime.mjs` đã có private ready record và đường shutdown qua stdin. Bổ sung định danh thế hệ và tín hiệu khi child thoát để coordinator dừng observer, timer và request đang chờ. Chỉ dùng ready record cho địa chỉ và local token. Xác minh Runtime qua `runtime-info` và artifact đã kiểm chứng có các route Product. Hướng dẫn yêu cầu build `0.3.0` có Product observation. Xác minh commit hoặc checksum của binary được đóng gói vì nhãn phiên bản chưa đủ. Launcher hiện chỉ khởi chạy bản managed trong gói Windows. Dùng Windows native để nghiệm thu bản đóng gói và dùng môi trường dev/agent đã xác minh để kiểm tra tương thích Linux.
- `product-run-view.mjs` hiện bỏ `cursor` và chỉ giữ một phần authorization. Tách bước đọc/kiểm tra `ProductSnapshot` và `AuthorizationView` cho nội bộ main khỏi phần chiếu dữ liệu sang renderer. Main giữ cursor, session, family, sequence, liên kết thiết bị và package identity để đối soát. Renderer nhận trạng thái, thời gian, thiết bị, thông điệp, tiến trình action/renewal và mã lỗi an toàn.
- `src/main/ipc/packages.js`, `src/preload/preload-runtime.js` và `product-run-store.js` là đường tích hợp hiện có. Bổ sung lệnh nhóm, đọc view, đăng ký nhận view và yêu cầu kết nối lại. Kiểm tra cửa sổ/frame tin cậy, payload cho phép và quyền với `runGroupId` trước mỗi lệnh. Phân biệt lệnh Cancel của một run đã gửi với `product-run:cancel-intent` đang dùng để bỏ yêu cầu Start chưa gửi. Áp dụng `VITE_ENABLE_PRODUCT_RUN` cho các IPC mới.
- Mỗi view có `revision` tăng dần trong main. Renderer đăng ký listener trước khi gọi lấy view, chỉ nhận revision mới hơn trong cùng phiên. Unmount gỡ listener, main tiếp tục observer và renewal. Chỉ giữ trong RAM lượt đang chạy và kết quả đang hiển thị. Giữ khóa package khi start/action chưa rõ kết quả hoặc run còn sống. Mở khóa khi Runtime xác nhận terminal hoặc khi đã đối soát kết quả sau process replacement.

## 3. Điều khiển Pause, Resume và Cancel ở cấp RunGroup

Main gửi `POST {runtimeBase}/product-runs/{runGroupId}/actions` với Runtime local Bearer, `Content-Type: application/json` và đúng một trường `{ "action": "PAUSE" }`, `RESUME` hoặc `CANCEL` tương ứng. Đường dẫn dùng group ID do Runtime cấp. Các thao tác này hoạt động khi thư mục package đã di chuyển vì không cần gửi header thư mục.

1. Thêm một cụm nút ở cấp nhóm trong `HomePage.jsx` hoặc component monitor cùng feature. Hiển thị từng thiết bị bên dưới để theo dõi. Trước khi Cancel, xác nhận rằng lệnh áp dụng cho cả nhóm. Pause cho công việc đã nhận đi đến checkpoint an toàn. Resume tiếp tục trên cùng nhóm và giữ phần tiến độ đã commit. Cancel hoàn tất lượt chạy và giải phóng tài nguyên, tiến trình Runtime tiếp tục phục vụ.
2. Giữ một action đang chờ trên mỗi nhóm. Chặn click trùng và Pause/Resume xung đột. Cho Cancel thay thế Pause/Resume đang chờ qua cùng coordinator. Dùng định danh action cục bộ để bỏ phản hồi đến muộn của lệnh bị thay thế. Hiển thị `Đang tạm dừng`, `Đang tiếp tục` hoặc `Đang hủy` cho đến khi snapshot xác nhận đích tương ứng `PAUSED`, `RUNNING` hoặc `CANCELLED`. Nếu run kết thúc tự nhiên trước đó, hiển thị trạng thái terminal thực tế. Trạng thái riêng của các thiết bị đã terminal vẫn lấy từ Runtime.
3. `202` cho biết đã nhận lệnh. Áp dụng snapshot kèm theo và theo dõi SSE, kèm đọc snapshot gộp trong thời gian chờ. `200` phản ánh đích idempotent của Runtime. Dùng snapshot trả về để chốt UI, kể cả khi nhóm vẫn `PAUSED` vì một điều kiện quyền. `409 {error,snapshot}` cập nhật snapshot an toàn trước khi báo xung đột hoặc hết hạn. `404` đối chiếu lại group ID đã biết và active read. Với mất kết nối, timeout hoặc `500`/`503`, đánh dấu chưa rõ kết quả và đọc lại cùng nhóm trước khi cho thử lại cùng action. Giới hạn thời gian tự đối soát. Giữ view và cho người dùng Retry khi chưa có bằng chứng kết thúc.
4. Hiển thị độc lập trạng thái quyền `ACTIVE`, `RENEWAL_REQUIRED`, `EXPIRED`, `ENDED` và trạng thái nhóm. Run `PAUSED` có thể xuất phát từ người dùng hoặc giới hạn thời gian lease. UI ghi nhận Pause do người dùng vừa yêu cầu khi có bằng chứng, còn với snapshot phục hồi dùng thông tin quyền hiện có và kết quả action của Runtime. Khóa Resume khi `EXPIRED`. Khi `ATTEMPT_BUDGET` đang giữ nhóm, hiển thị đang cần gia hạn và để Runtime quyết định khi nào đủ ngân sách để tiếp tục. Gia hạn thành công không gửi Resume thay người dùng.

## 4. Theo dõi trạng thái và thông điệp bằng Product SSE

### Kết nối, giải mã và định tuyến

- Electron main mở một `GET {runtimeBase}/product-events` cho Runtime đang sở hữu. Gửi local Bearer và `Accept: text/event-stream`, thêm `Last-Event-ID` khi replay. Kết nối live ban đầu bỏ qua header `Last-Event-ID`. Request không có body/query. Chặn redirect và kiểm tra status/content type trước khi đọc stream. Các route Development `/events` và `/runs` nằm ngoài luồng Product.
- Giải mã UTF‑8 theo chunk, chỉ xử lý frame đã kết thúc bằng dòng trống. Kiểm tra `id` bằng `data.cursor`, `event` bằng `data.type`, timestamp UTC, UUID nhóm/thiết bị và đúng cấu trúc payload. Giới hạn 16 KiB cho JSON event, 64 KiB cho vùng đệm parser và 128 frame chờ. Heartbeat `: heartbeat` cập nhật tình trạng kết nối và không đổi cursor. Heartbeat bình thường khoảng 15 giây khi rảnh. Chọn watchdog có dư địa, ví dụ 45 giây, rồi reconnect có giới hạn.
- Cursor dương dùng chuỗi thập phân hoặc `BigInt` trong phạm vi int64. Coi khoảng nhảy cursor là bình thường vì journal dùng chung. Đưa frame vào reducer tuần tự và định tuyến bằng `runGroupId`. View và scheduler chỉ nhận event của run đã xác nhận thuộc tài khoản/process hiện tại. Frame hợp lệ của nhóm khác có thể được đánh dấu đã xử lý sau khi định tuyến mà không lưu payload hay phát IPC.

| Sự kiện | Xử lý trong Launcher |
| --- | --- |
| `RUN_GROUP_STATE_CHANGED` | Áp dụng trạng thái nhóm và gộp một lần đọc snapshot để có thống kê và mốc thời gian chính xác. |
| `DEVICE_EXECUTION_STATE_CHANGED` | Cập nhật trạng thái và mã lỗi an toàn của thiết bị theo `deviceExecutionId`. Nếu chưa có ánh xạ serial, giữ trong phần đệm có giới hạn trong lúc đối soát snapshot. |
| `PUBLISHER_MESSAGE` | Thêm dòng gồm `cursor`, `occurredAt`, `deviceExecutionId`, serial, `outcome` và `message`. Hai frame khác cursor mang cùng nội dung vẫn là hai kết quả. |
| `AUTHORIZATION_STATE_CHANGED` | Kiểm tra authorization view và cập nhật trạng thái quyền. `ACTIVE` có thể xác nhận một lease đã commit. `EXPIRED` và `ENDED` dừng lịch gia hạn. Dùng trạng thái nhóm và thiết bị để xác định kết quả thực thi. |
| `AUTHORIZATION_RENEWAL_REQUIRED` | Dùng `SCHEDULED` hoặc `ATTEMPT_BUDGET` để đánh thức scheduler của đúng family/session/sequence. Replay không tạo thêm intent gia hạn. |

### Start, snapshot và reconnect

1. Sau Start `201`, cài admission snapshot và subscribe sau cursor của snapshot. Nếu stream đã mở, giữ frame thuộc nhóm mới trong giới hạn trước khi xác nhận admission rồi xử lý hoặc reconnect từ admission cursor. Khi Start chưa rõ kết quả, đối chiếu bằng group ID từ prepare, `GET /product-runs/{id}` và active read. Chỉ nhận nhóm có danh tính đã biết, kể cả khi kết quả terminal xuất hiện trước khi UI kết nối.
2. Giữ riêng `processedCursor` của stream và `snapshotStateCursor` của trạng thái. Snapshot mới hơn có thể cập nhật trạng thái nhưng chỉ frame đã áp dụng mới đẩy `processedCursor`. Khi replay, bỏ qua cập nhật trạng thái đã được snapshot bao phủ và vẫn thêm các thông điệp chưa thấy trong khoảng đó. Khử trùng lặp bằng cursor. Reducer dùng cùng quy tắc cho snapshot từ action, đọc chủ động và reconnect để phản hồi HTTP cũ không ghi đè trạng thái mới.
3. Khi mất kết nối, giữ view cuối cùng và đánh dấu có thể đã cũ. Probe Runtime, reconnect với backoff có giới hạn từ `processedCursor` và cho Retry khi hết lượt tự thử. Hủy stream cũ trước khi mở stream mới. Frame sai hoặc tràn bộ đệm làm đóng kết nối và khởi động đối soát từ cursor đã xử lý. Nếu lỗi lặp lại ở cùng vị trí, dừng vòng tự thử và báo lỗi kết nối/phiên bản an toàn. Không nhảy qua frame lỗi để giả vờ stream liên tục.
4. Khi `410 EVENT_CURSOR_EXPIRED`, đọc **full ProductSnapshot** của nhóm, báo phần thông điệp cũ không còn truy xuất được và mở lại sau cursor mới. Giữ các dòng đã hiển thị kèm dấu gián đoạn. Authorization GET chỉ có trạng thái quyền, thiếu cursor. Nếu active GET trả `404` lúc idle, kết nối live trước rồi đọc lại active để khép khoảng trống. Giữ phần đệm giới hạn trong lúc chờ snapshot. Khi không có cursor trước đó, monitor chỉ có trạng thái hiện tại và thông điệp nhận được từ lúc bắt đầu quan sát.
5. Khi process Runtime thay thế, dừng stream và timer cũ, probe process mới và đọc kết quả lưu của group đã biết. Hiển thị `INTERRUPTED` khi Runtime xác nhận từ recovery. Chặn replay lệnh/lease của process cũ sang process mới. Một lần rớt SSE hoặc child thoát chưa đủ để kết luận Cancel hay thất bại thực thi.

### Monitor cho customer

- Hiển thị riêng tình trạng kết nối, trạng thái nhóm/thiết bị và trạng thái quyền. Thêm danh sách thông điệp mới nhất với bộ lọc theo serial. Giữ tối đa 100 dòng trong RAM, gom cập nhật IPC theo đợt và dùng snapshot gộp theo thay đổi trạng thái. Journal khoảng 10.000 event toàn cục chỉ hỗ trợ replay trong cửa sổ lưu giữ. Hiển thị rõ khi lịch sử bị cắt hoặc hiện chưa có thông điệp.
- Render text thuần, giữ xuống dòng và hỗ trợ Unicode. `FAILURE` có thể là nhánh đã được xử lý, `SUCCESS` có thể đến trước khi `post-delay` xong. Badge của nhóm và thiết bị lấy từ trạng thái Runtime. Gói nghiệm thu cần cấu hình sẵn text phân biệt cho từng bước muốn customer nhìn thấy.

## 5. Gia hạn execution lease khi run còn sống

### Chuẩn bị dữ liệu và lịch

1. Trong `product-run-backend.mjs` và coordinator, đọc phần payload Base64URL của compact lease bằng `Buffer` sau khi kiểm tra giới hạn 8 KiB, cấu trúc token và UTF‑8/JSON. Kiểm tra UUID, sequence hợp lệ, user/entitlement, execution, Product/Release/hash, family, session, key thumbprint và thứ tự các mốc thời gian. Với lease đầu tiên, đối chiếu với phiên tài khoản đã xác nhận và prepared session, rồi đối chiếu bản Runtime chấp nhận với snapshot. Với renewal, giữ nguyên các binding và kiểm tra sequence cùng `refreshAfter`/`expiresAt` tiến lên. Đây là metadata dùng để lập lịch và kiểm tra phản hồi. Runtime xác minh chữ ký và quyết định quyền thực thi.
2. Giữ riêng grant Backend đã cấp và `AuthorizationView` Runtime đã chấp nhận, kể cả khi Start đang chờ xác nhận. Grant mới chưa được Runtime chấp nhận không tăng deadline của run. Claims dùng Unix giây. Public view và Backend `serverTime` dùng UTC string. Dùng mẫu thời gian Backend với đồng hồ đơn điệu và biên bảo thủ cho độ trễ mạng. Sau suspend/wake tính lại thời gian, chặn timer quá dài và kiểm tra deadline trước mỗi retry. Khi ước tính chạm deadline, ngừng cấp intent mới và đọc Runtime để xác nhận trạng thái hết hạn.
3. Một scheduler và tối đa một renewal intent cho mỗi run. Chạy ở `refreshAfter` hoặc sớm hơn khi có `AUTHORIZATION_RENEWAL_REQUIRED`. Sau khi cài snapshot hoặc nối lại, xem cả view `RENEWAL_REQUIRED` để xử lý trường hợp bỏ lỡ SSE. Gộp timer, SSE, view và Retry nếu cùng grant. Dừng khi nhóm terminal, quyền `ENDED`/`EXPIRED`, owner đổi hoặc logout. User Pause vẫn giữ timer.

### Hai bước gia hạn và đối soát

**Backend** dùng Customer Bearer theo Backend API prefix và quyền route renewal.

```text
POST /execution-authorizations/{leaseFamilyId}/renew
{requestId, executionId, runtimeSessionId, currentLeaseId, sequence}
```

Giữ UUID và body nguyên qua retry, gồm **lease ID và sequence cũ**. Chấp nhận `201` cấp mới hoặc `200` replay và đọc `data.authorization` gồm `{lease, serverTime}` sau khi đối chiếu `data.requestId` và `data.executionId`. Renewal không mang key envelope. Giới hạn body 32 KiB. Khi cấp grant hợp lệ, lưu pending submission trước khi gửi Runtime.

**Runtime** dùng local Bearer, probe `runtime-info` và kiểm tra cùng process trước khi nộp.

```text
POST /product-runs/{runGroupId}/authorization/renew
{requestId, runtimeSessionId, authorization: {lease, serverTime}}
```

Dùng một UUID v4 khác với UUID Backend, cố định cho lần nộp này. Body tối đa 32 KiB. Gửi đúng lease Backend vừa cấp. Session và group giữ nguyên, không thêm key envelope hoặc header thư mục. `200` trả bare `AuthorizationView` gồm `executionId`, `state`, `runtimeSessionId`, `leaseFamilyId`, `sequence`, `refreshAfter`, `expiresAt`. Đối chiếu đủ binding, sequence và deadline với grant đang gửi trước khi cập nhật lịch từ grant đã chấp nhận.

| Tình huống | Xử lý |
| --- | --- |
| Backend mất kết nối, timeout hoặc `503` | Retry cùng intent trong giới hạn còn hiệu lực. Khi Backend chưa trả kết quả, giữ nguyên base cũ cho replay. |
| Backend `401` | Làm mới Customer Bearer cùng tài khoản một lần theo luồng dưới đây, rồi gửi lại đúng renewal body. Nếu cần đăng nhập lại, hiển thị yêu cầu đăng nhập và giữ deadline Runtime đã chấp nhận. |
| Backend từ chối, `409` base cũ hoặc deadline không tiến | Giữ deadline đang có. Hiển thị lỗi an toàn tương ứng. Không tạo UUID mới liên tục. Đọc Runtime để xác nhận trạng thái hiện hành khi cần. |
| Runtime mất phản hồi, `500`, `503` hoặc `409 RUNTIME_BUSY` | Giữ nguyên local UUID, session và lease. Probe và đối chiếu authorization GET hoặc SSE. Khi `ACTIVE` khớp đúng family/session/sequence/deadline, xem đó là bằng chứng commit và chờ live view ổn định nếu GET tạm `503`. Nếu cần gửi lại, chỉ gửi local submission đã lưu. |
| Runtime `401`, `404`, `409 IDEMPOTENCY_CONFLICT`, `409 INVALID_EXECUTION_STATE` hoặc `422` | Kiểm tra process/route, group và binding, đọc trạng thái để quyết định dừng intent hay giữ kết quả terminal. Báo lỗi an toàn và giữ deadline cũ nếu chưa có xác nhận commit. |
| Runtime `409 AUTHORIZATION_EXPIRED` hoặc replay trả `EXPIRED`/`ENDED` | Dừng gia hạn. Dùng snapshot để phân biệt run hết quyền đang chờ với run đã kết thúc. Receipt lịch sử không khôi phục quyền. |

### Customer Bearer và vòng đời tài khoản

- Checkout Launcher có login/logout và lưu refresh token, nhưng Axios hiện chưa xử lý refresh trên `401`. Backend có `POST /auth/refresh-token` với `{refreshToken}` và trả cặp token mới. Bổ sung một refresh coordinator dùng chung để main có thể gia hạn Product khi renderer reload. Đồng bộ cặp token đã xoay với cơ chế đăng nhập hiện tại qua IPC giới hạn. Kiểm tra danh tính tài khoản từ phiên Backend đã xác nhận, không dựa riêng vào digest token hay ID tự khai từ renderer. Điều phối một refresh tại một thời điểm vì Backend xoay refresh token. Nếu mất phản hồi và token cũ đã bị dùng, yêu cầu đăng nhập lại khi không thể đối soát. Token đăng nhập và execution lease là hai vòng đời độc lập.
- Dùng cùng định danh phiên tài khoản khi chỉ xoay token. Logout hoặc chuyển tài khoản chặn Start/action mới, vô hiệu hóa request in-flight, dừng observer/timer và dừng Runtime do Launcher sở hữu theo cơ chế hiện có, rồi dọn credentials/view/lease trong RAM. Kết quả đến muộn phải qua kiểm tra phiên tài khoản và thế hệ Runtime trước khi được áp dụng. Với process standalone dùng để phát triển, đối soát nhóm đã biết và dùng Cancel khi cần dừng nhóm. Chỉ gửi shutdown tới process do Launcher sở hữu.
- Lease, key envelope, local token, auth headers và raw response chỉ xử lý ở main cho luồng Product. Giữ metadata tối thiểu sau admission, xóa dữ liệu nhạy cảm khi terminal, thay owner hoặc thoát app. Các kênh Product IPC chỉ gửi view đã chiếu và mã lỗi an toàn. Logout, đóng app và Cancel nhóm dùng các intents riêng.

## 6. Cấp quyền lại sau hard expiry bằng session mới (J14)

### Điều kiện mở tính năng

- Runtime `staging` đã có API renewal và Product SSE. Router hiện chưa có `POST /product-runs/{id}/authorization/reauthorize`. Agent khởi tạo Product session service với nguồn reauthorization là `nil`. Backend có route cấp ban đầu và renewal, nhưng DTO cấp ban đầu đang khóa `purpose: START` và `previousLeaseFamilyId: null`. Vì vậy chưa có đường cấp quyền lại end-to-end trong các checkout hiện tại.
- MVP hiển thị `Quyền thực thi đã hết hạn` khi Runtime xác nhận `EXPIRED`, giữ kết quả và thông điệp đã có, cho Cancel nhóm cũ rồi để người dùng chủ động tạo lượt chạy mới. Kiểm tra terminal qua snapshot trước khi mở Start. Khi Backend fresh-session issuance và Runtime J14 cùng có artifact xác minh, chạy nghiệm thu luồng dưới đây rồi mới hiển thị nút `Cấp quyền lại`.

### Luồng tích hợp sau khi hai dịch vụ sẵn sàng

1. Chỉ bắt đầu từ thao tác rõ ràng của người dùng khi cùng Runtime owner còn sống, nhóm vẫn `PAUSED` bởi hard expiry đã settle và đúng package còn được cài. Probe và đọc snapshot/authorization. Giữ nguyên `runGroupId`, package root/ref cùng Product/Release/hash và family. Chặn renewal song song. Cho Cancel chấm dứt intent và ngăn phản hồi cũ được áp dụng.
2. Dùng `POST /product-sessions` với local Bearer và header thư mục chuẩn, gửi `{requestId, purpose:"REAUTHORIZE", runGroupId, package:{packageRef, packageHash, launcherVersion}}`. Đối chiếu `executionId` bằng group hiện có, `previousLeaseFamilyId` bằng family đã hết hạn, package identity khớp, expiry của prepared session còn hiệu lực và session/key thumbprint mới. Dùng UUID prepare ổn định cho replay.
3. Gọi Backend `POST /execution-authorizations` với Customer Bearer và một UUID issuance riêng, gửi `purpose: "REAUTHORIZE"`, `executionId`, `productId`, `releaseId`, `packageHash`, session/public key/thumbprint mới và `previousLeaseFamilyId`. Backend kiểm tra quyền hiện tại cho đúng Release, cấp lease sequence cao hơn trong cùng family và trả key envelope mới dành cho session mới. Thử lại theo cùng UUID/body khi chưa rõ kết quả.
4. Gọi Runtime `POST /product-runs/{runGroupId}/authorization/reauthorize` với local Bearer, cùng header thư mục lúc prepare và body `{requestId, runtimeSessionId, authorization:{lease,keyEnvelope,serverTime}}`. Dùng UUID submission riêng và giữ payload nguyên khi retry. Đối chiếu `200 ProductSnapshot` hoặc đọc cùng group/authorization sau timeout. Chỉ bắt đầu lịch renewal cho binding mới khi Runtime đã xác nhận. Dùng snapshot/SSE để hiển thị trạng thái sau cấp quyền lại và tôn trọng Pause do người dùng.
5. Nghiệm thu Runtime giữ input, biến, thiết bị, checkpoint, vòng lặp và tiến độ retry/post-delay đã xác nhận trong cùng run. Không có Start lần nữa và các thao tác đã hoàn thành không bị thực thi lại. Process thay thế, run terminal hoặc package không còn đúng là các trường hợp chặn thao tác. Giữ kết quả đã lưu để người dùng quyết định bước tiếp theo.

## 7. Checklist triển khai theo stage

Đánh dấu mỗi stage sau khi đạt tiêu chí **Hoàn thành khi**. Thêm ca hồi quy cần thiết vào `test/product-run.test.mjs` hoặc đưa file test mới vào script `npm test`. Stage 11 là mốc nghiệm thu MVP. Stage 12 mở riêng khi Backend và Runtime hỗ trợ J14.

### Stage 00 — Chốt môi trường và hành vi hiện tại

- [ ] Ghi build ID hoặc checksum Runtime, Backend mục tiêu, quyền Start/Renew, gói Product thử nghiệm và hai thiết bị/emulator. Chọn workflow có vòng lặp, `post-delay`, một bước có thông điệp và một bước không cấu hình thông điệp. Xác nhận môi trường thử lease ngắn.
- **Hoàn thành khi** `npm test` có kết quả baseline, chạy được Start và đọc snapshot cho hai thiết bị trên build mục tiêu. Ghi rõ mục nào thiếu artifact hoặc môi trường.

#### Kết quả Stage 00 ngày 08/12/2026

- **Launcher baseline đạt.** `npm test` pass 32/32 trên Windows, Node `v22.12.0`, Launcher HEAD `41c027e`. Các test gồm intent hai thiết bị, Start chưa rõ kết quả và khóa package trong lúc admission.
- **Runtime bundle hiện có cần cập nhật trước khi thử SSE.** Binary trong `.runtime-bundle` và bản `out` cùng SHA-256 `B5BDB7DE358CC0C8DECD1E07BC78ABF56DFA80207789DC3506818EE6F9424110`. Kiểm tra tĩnh không tìm thấy route `/product-events` trong binary này. Runtime source mục tiêu là `ee3d2db` với Product SSE, authorization GET và renewal.
- **Runtime ứng viên đã xác minh.** Build Windows x64 `0.3.0` từ commit `ee3d2dbb2b9c82edf9c28a1df7dea676b6913c05`, SHA-256 `41E8069911DC5310B604E2AC3E35688AC8DC8145381BCC1713483BFC794B4BF7`. Artifact nằm tại `%TEMP%/a2matex-stage00-a04a5f0097da493b99679c0d95b58700/a2matex-runtime.exe`. Chạy binary dưới owner stdio với trạng thái tạm, xác nhận `/runtime-info` trả `200`, `/product-events` trả `200 text/event-stream` và shutdown thành công. Dùng source đã commit vì working tree Runtime có dòng debug in content key ở đường mở key envelope.
- **Smoke test Runtime hai thiết bị mô phỏng đạt.** Harness Windows chạy với gói mã hóa fixture, signer tạm, ADB mô phỏng và lease 60 giây. Prepare `201`, Start `201`, replay Start `200` giữ cùng group, snapshot `200` xác nhận cả hai thiết bị `SUCCEEDED` với thời gian thực thi chồng lấn. Lần đầu gặp `ADB_UNAVAILABLE` vì harness cũ cấu hình qua biến môi trường. Bản harness trong thư mục tạm đã chuyển sang YAML theo hợp đồng hiện tại.
- **Backend thử nghiệm.** Launcher đã bật Product Run và có Backend URL trong cấu hình. Backend checkout `ad4b308` có route `POST /execution-authorizations` và `POST /execution-authorizations/{leaseFamilyId}/renew`. Test HTTP controller pass 19/19, gồm kiểm tra `401`/`403` ở luồng cấp quyền Start. Cấu hình Backend cục bộ bật execution authorization, đang đặt lease 1.800 giây và lead 600 giây. Quyền hai route của tài khoản Customer và cấu hình lease ngắn trên môi trường thử nghiệm triển khai vẫn chờ xác minh. Kịch bản chạy lease ngắn dùng cấu hình riêng của môi trường thử nghiệm, ví dụ `60` giây và lead `30` giây khi timeout của các bước phù hợp.
- **Workflow được chọn.** Dùng [T23 `compile-integrated-loop.json`](../a2matex-runtime/examples/t23/compile-integrated-loop.json) làm nguồn để tạo một Product Release thử nghiệm. Workflow có loop, `postDelayMs` và thông điệp do publisher cấu hình. Chọn thêm một bước không có text để đối chiếu monitor, dùng tọa độ Tap và resource ID vô hại trên màn hình thử nghiệm. Việc tạo hoặc chọn Release đúng workflow và xác thực package bằng Backend mục tiêu vẫn chờ xác minh.
- **Thiết bị thật/emulator đang chờ.** `adb devices` chưa thấy thiết bị; Android SDK không liệt kê AVD. Nghiệm thu qua Launcher với Backend triển khai và hai thiết bị vẫn mở.

### Stage 01 — Readiness và projection nội bộ

- [x] Mở rộng `runtime-session.mjs` với authenticated `runtime-info`, active read và authorization read. Bổ sung định danh thế hệ child trong `managed-runtime.mjs`. Tách dữ liệu nội bộ của snapshot khỏi safe view trong `product-run-view.mjs`.
- **Hoàn thành khi** đọc được snapshot có cursor và authorization binding trong main, renderer chỉ nhận các trường được phép, client phát hiện process thay thế hoặc credential sai.

**Kết quả Stage 01 ngày 08/12/2026.** `npm test` pass 35/35 và `npm run build` pass. Các test xác nhận readiness cùng local Bearer, phát hiện đổi thế hệ/credential trước admission, bỏ phản hồi đến muộn khi child thoát và giữ cursor int64 dạng chuỗi cùng authorization binding trong main. Bản Runtime Windows ứng viên của Stage 00 chạy qua `runtime-host` và `createManagedRuntime` với dữ liệu tạm. `runtime-info` trả `200`, hai route đọc Product trả `404` đúng kỳ vọng khi chưa có nhóm, tín hiệu thế hệ bị hủy sau khi child thoát. Kiểm tra tích hợp Backend triển khai và Android thật/emulator vẫn theo các mục nghiệm thu đang mở của Stage 00.

### Stage 02 — Ownership và IPC view

- [x] Chuyển lượt chạy đã gửi sang ownership theo phiên tài khoản và thế hệ Runtime trong `product-run-service.mjs`. Main xác minh phiên qua Backend `GET /profiles/me`. Thêm IPC đọc/đăng ký view theo revision cho main frame của cửa sổ Launcher. Giữ xác nhận Start ở đúng cửa sổ và khóa package khi admission chưa rõ.
- **Hoàn thành khi** Start hiện có vẫn chạy, Start chưa rõ được đối soát cùng group, renderer reload lấy lại view và sender hoặc tài khoản khác không truy cập được. Phản hồi của process cũ không ghi đè view mới.

**Kết quả Stage 02 ngày 08/12/2026.** `npm test` pass 40/40 và `npm run build` pass. Test xác nhận reattach cùng tài khoản sau reload và xoay token, đối soát Start chưa rõ bằng cùng group, giữ khóa package và bỏ phản hồi từ thế hệ Runtime cũ. Kiểm tra với Electron adapter giả lập xác nhận chỉ frame chính của cửa sổ Launcher được đăng ký, renderer bỏ revision cũ và gỡ listener khi unmount. Smoke test Electron native với cửa sổ ẩn hết thời gian ở `app.whenReady()` trong môi trường chạy hiện tại. Kiểm tra native đầy đủ vẫn theo mốc nghiệm thu bản đóng gói.

### Stage 03 — Action cấp nhóm trong main

- [x] Thêm client gửi `PAUSE`, `RESUME`, `CANCEL` qua `product-run:action` trong main. Xác thực tài khoản, group và thế hệ Runtime. Đối soát qua snapshot khi gặp `202`, `409`, timeout hoặc lỗi commit chưa rõ. Cancel có thể thay thế action đang chờ.
- **Hoàn thành khi** test chứng minh mỗi thao tác chỉ gửi một lệnh cấp nhóm, `200`/`202`/`409` được xử lý đúng và lỗi transport dẫn đến đọc lại cùng nhóm trước khi retry.

**Kết quả Stage 03 ngày 08/12/2026.** `npm test` pass 50/50 và `npm run build` pass. Test Launcher bao phủ HTTP `200`/`202`/`409`, mất phản hồi và `500`/`503`, `404` đối soát đúng nhóm, Resume còn giữ `PAUSED` khi chờ gia hạn, và Cancel bỏ qua phản hồi đến muộn của Pause. Khi chưa xác nhận kết quả, main cập nhật `pendingAction` và đọc snapshot với số lần giới hạn. Gửi lại lệnh cần thao tác chủ động và một lần đọc lại cùng nhóm thành công. Hai test Runtime cho HTTP mapping và điều khiển Product trên hai thiết bị mô phỏng pass trên Windows sau khi sửa mã hóa đường dẫn trong fixture tạm. Stage 04 nối preload/store và các nút trên monitor.

### Stage 04 — Nút điều khiển và trạng thái chờ

- [x] Nối action vào monitor qua preload/store. Thêm nút cấp nhóm, xác nhận trước Cancel và trạng thái đang xử lý. Hiển thị từng thiết bị và cho Cancel khi quyền `EXPIRED`.
- **Hoàn thành khi** thử được Pause tại checkpoint, Resume giữ tiến độ và Cancel khi đang chạy, đang Pause hoặc đã hết quyền. Có ca Cancel khi Pause đang chờ và ca một thiết bị lỗi nhưng thiết bị còn lại tiếp tục. Sau Cancel, Runtime vẫn trả `runtime-info`.

**Kết quả Stage 04 ngày 08/12/2026.** `npm test` pass 52/52 và `npm run build` pass. Smoke test Chrome headless dùng preload và IPC giả lập xác nhận nút cấp nhóm, trạng thái chờ, hộp thoại Cancel mặc định chọn `Keep running`, Cancel thay Pause, Resume bị khóa khi quyền hết hạn, Retry đúng nhóm và trạng thái riêng khi một thiết bị lỗi. Test Runtime Windows xác nhận Pause/Resume giữ tiến độ, Cancel lúc đang chạy hoặc đã hết quyền và giữ kết quả của thiết bị lỗi. Smoke HTTP với hai thiết bị ADB mô phỏng xác nhận cả hai chuyển `PAUSED`, sau đó chuyển `CANCELLED` dù POST Cancel trả `503`. Một GET snapshot xác nhận kết quả mà không cần gửi lại lệnh, và `/runtime-info` vẫn trả `200`. Nghiệm thu trên Launcher đóng gói với Backend triển khai và thiết bị thật/emulator vẫn theo Stage 11.

### Stage 05 — Transport và parser Product SSE

- [x] Thêm native stream với local Bearer, heartbeat watchdog, parser theo chunk, giới hạn bộ đệm và kiểm tra envelope.
- **Hoàn thành khi** parser đọc đúng UTF-8 bị chia chunk và cursor lớn hơn `Number.MAX_SAFE_INTEGER`. Heartbeat không đổi cursor. Frame sai, ID lệch JSON và tràn bộ đệm đi vào nhánh đóng kết nối có kiểm soát.

**Kết quả Stage 05 ngày 08/12/2026.** `npm test` pass 58/58 và `npm run build` pass. Native client chỉ mở một Product stream cho Runtime đang kết nối, gửi `Last-Event-ID` từ cursor được cung cấp và tách timeout mở HTTP khỏi watchdog 45 giây. Parser kiểm tra năm loại event công khai, UTF-8, cursor int64 dạng chuỗi, giới hạn 16 KiB cho JSON và 64 KiB cho frame. Consumer kéo từng event nên transport không tích hàng đợi frame. Timeout, frame lỗi và thay thế Runtime đóng stream có kiểm soát. Smoke test với Runtime Windows và hai thiết bị ADB mô phỏng đã đọc event thật, rồi mở lại sau cursor vừa xử lý để nhận các event còn lại. Stage 06 sẽ nối stream vào reducer và xử lý reconnect tự động cùng `410` bằng full snapshot.

### Stage 06 — Ghép SSE với snapshot và replay

- [x] Đưa SSE và snapshot từ Start/action/read vào cùng reducer. Tách `processedCursor` khỏi `snapshotStateCursor`, xử lý startup race và reconnect có giới hạn. Dùng full snapshot để rebase khi `410`.
- **Hoàn thành khi** test bao phủ snapshot đến trước replay, sự kiện trùng cursor, cùng text khác cursor, frame nhóm khác, mất stream, `410` và process thay thế. Phản hồi HTTP cũ không kéo lùi trạng thái và replay vẫn bổ sung thông điệp chưa thấy.

**Kết quả Stage 06 ngày 08/12/2026.** `npm test` pass 62/62 và `npm run build` pass. Sau Start `201`, main cài admission snapshot rồi replay từ cursor của response. Với Start chưa rõ kết quả và GET active `404`, main mở live rồi đọc lại danh tính nhóm đã biết. Observer lưu tối đa 100 thông điệp trong RAM, gộp IPC và đọc lại snapshot theo đợt khi trạng thái nhóm/thiết bị đổi. Test tích hợp dùng SSE và HTTP giả lập xác nhận replay qua snapshot mới hơn, giữ thông điệp cùng text khác cursor, chặn ghi đè từ HTTP cũ, phục hồi `410`, hủy stream của Runtime cũ và Retry thủ công sau khi hết lượt tự nối. Monitor báo khi trạng thái có thể đã cũ. Hiển thị và lọc thông điệp theo thiết bị thuộc Stage 07.

### Stage 07 — Monitor thông điệp theo thiết bị

- [x] Hiển thị riêng trạng thái kết nối, run và quyền. Thêm lịch sử thông điệp Product theo serial, giờ địa phương và outcome, kèm bộ lọc thiết bị và chỉ báo lịch sử bị gián đoạn hoặc rút gọn. Dùng cập nhật IPC theo đợt và giới hạn 100 dòng từ main.
- **Hoàn thành khi** customer thấy đúng thông điệp `SUCCESS`/`FAILURE` trên hai thiết bị, kể cả Unicode và nội dung giống nhau ở các cursor khác nhau. Bước không cấu hình text, retry và `post-delay` thể hiện đúng hợp đồng. View/IPC không lộ dữ liệu private.

**Kết quả Stage 07 ngày 08/12/2026.** `npm test` pass 62/62 và `npm run build` pass. Chrome headless với IPC giả lập xác nhận lọc hai thiết bị, nhãn Success/Failure, timestamp, thông điệp Unicode trùng nội dung, ký tự markup hiển thị dưới dạng text, lịch sử bị gián đoạn/rút gọn và reset bộ lọc khi sang run khác. Test Launcher xác nhận giới hạn 100 dòng và projection chỉ chứa trường công khai. Ba test Runtime trên Windows xác nhận quan sát Product với hai thiết bị mô phỏng, thông điệp kết quả cuối, retry, post-delay và không công khai dữ liệu riêng của workflow. Nghiệm thu Launcher đóng gói với Backend triển khai và thiết bị Android thật/emulator vẫn theo Stage 11.

**Batch monitor.** Launcher tự mở popup khi main gửi batch và cập nhật thiết bị khi Runtime xác nhận. Cột trái hiển thị số thiết bị đang chạy, thành công hoặc lỗi và danh sách theo serial. Cột phải hiển thị thông điệp và lỗi an toàn của thiết bị được chọn. Người dùng có thể đóng popup và mở lại từ Product Library trong khi batch tiếp tục chạy.

**Ảnh bằng chứng trong tương lai.** Khi Product Runtime hỗ trợ ảnh bằng chứng cho bước thất bại, hiển thị ảnh trong chi tiết thiết bị bên cạnh thông điệp lỗi tương ứng. Product API cần cung cấp định danh công khai của ảnh, liên kết đúng `runGroupId`, `deviceExecutionId` và lần thất bại đã xác nhận, cùng quyền đọc dành cho customer. Chỉ hiển thị bằng chứng khi Runtime xác nhận có ảnh và cho phép truy cập.

### Stage 08 — Giao dịch gia hạn Backend → Runtime

- [x] Sau Stage 02, đọc metadata lease trong main và xây dựng luồng renewal hai bước với hai UUID cố định. Tách Backend-issued grant khỏi Runtime-accepted view. Cho gọi luồng từ test qua một trigger nội bộ để kiểm tra trước khi thêm scheduler.
- **Hoàn thành khi** test HTTP giả lập kiểm tra mất phản hồi ở mỗi bên, Backend `200` replay, Runtime commit rồi mất ACK, authorization GET tạm `503`, conflict và grant không tiến. Nếu Backend đã cấp thành công, retry Runtime không xin grant mới.

**Kết quả Stage 08 ngày 08/12/2026.** `npm test` đạt 70/70, `npm run build` thành công và bốn test Go tập trung vào renewal đạt trên bản sao Runtime dành cho kiểm thử Windows. Test Launcher xác nhận hai UUID được giữ nguyên khi thử lại, lease đã cấp được dùng lại sau khi mất phản hồi Runtime, và HTTP GET hoặc SSE có thể xác nhận Runtime đã áp dụng lease. Deadline chỉ thay đổi sau khi Runtime xác nhận và batch đang Pause giữ nguyên trạng thái. Refresh Customer Bearer thuộc Stage 09, tự động kích hoạt renewal thuộc Stage 10. Nghiệm thu Launcher đóng gói với Backend và Runtime thật thuộc Stage 11.

### Stage 09 — Refresh Customer Bearer và vòng đời tài khoản

- [x] Sau Stage 02, thêm refresh coordinator một request tại một thời điểm. Đồng bộ credentials cùng tài khoản và dọn dữ liệu khi logout hoặc đổi tài khoản. Sau Stage 08, nối nhánh Backend `401` với đúng renewal intent đang chờ.
- **Hoàn thành khi** lượt chạy tồn tại qua xoay token cùng tài khoản và renderer reload. Nhiều yêu cầu đồng thời chỉ xoay token một lần. Logout, đổi tài khoản hoặc child replacement chặn phản hồi cũ và dừng observer/timer thuộc owner cũ.

**Kết quả Stage 09 ngày 08/12/2026.** Axios và luồng renewal dùng chung refresh trong Electron main. Main xác nhận cặp token mới qua `/profiles/me`, đồng bộ lại qua IPC và giữ nguyên UUID lẫn body của renewal sau Backend `401`. Khi cần đăng nhập lại, monitor cho mở trang đăng nhập và giữ deadline lease Runtime đã xác nhận. Logout hoặc đổi tài khoản hủy công việc của phiên cũ và dừng Runtime do Launcher quản lý. `npm test` đạt 77/77, build renderer, main và preload thành công. Kiểm thử Axios giả lập xác nhận lưu cặp token mới, gửi lại request bằng Bearer mới và bỏ phản hồi cũ khi đổi tài khoản. Scheduler thuộc Stage 10. Kiểm thử với Backend và Runtime thật trên bản đóng gói thuộc Stage 11.

### Stage 10 — Tự động gia hạn và xử lý hết quyền

- [x] Sau các Stage 06, 08 và 09, nối scheduler với `refreshAfter`, authorization SSE và snapshot reconciliation. Dùng mốc thời gian Backend với đồng hồ đơn điệu. Dừng khi terminal hoặc hết hạn. Giữ Cancel và khóa Resume khi Runtime xác nhận `EXPIRED`.
- **Hoàn thành khi** test đồng hồ giả bao phủ timer và SSE đến cùng lúc, `ATTEMPT_BUDGET` đến sớm, Pause dài, delay mạng, suspend/wake và terminal. Gia hạn chỉ cập nhật deadline sau khi Runtime xác nhận. Pause do người dùng vẫn được giữ.

**Kết quả Stage 10 ngày 08/12/2026.** Electron main duy trì một lịch cho batch, kích hoạt theo `refreshAfter` hoặc sớm hơn nếu SSE hoặc snapshot báo `RENEWAL_REQUIRED`. Lịch dùng `serverTime` và thời gian đơn điệu, mỗi timer chờ tối đa 60 giây. Lỗi tạm thời thử lại cùng renewal intent với thời gian chờ tăng dần. Khi máy thức dậy hoặc lease chạm deadline ước tính, Launcher đọc Runtime để xác nhận trạng thái. Monitor hiển thị thời hạn Runtime đã xác nhận. Batch đang Pause vẫn được gia hạn. Khi Runtime xác nhận `EXPIRED`, Launcher dừng lịch, khóa Resume và giữ Cancel.

`npm test` đạt 86/86, build renderer, Electron main và preload thành công. Sáu test Go về budget hold, Pause và hard expiry đạt trên bản sao Runtime dành cho kiểm thử Windows. Kịch bản suspend/wake của Launcher dùng đồng hồ giả. Nghiệm thu bản đóng gói với Backend, Runtime và thiết bị thật thuộc Stage 11.

### Stage 11 — Nghiệm thu MVP trên bản đóng gói

- [ ] Sau các Stage 04, 07 và 10, chạy `npm test`, `npm run build` và thử Electron main/preload qua `npm start` hoặc bản đóng gói. Kiểm tra Windows native với Backend/Runtime thật, gói Product thật, hai thiết bị/emulator và lease ngắn. Với Linux, ghi rõ môi trường agent/dev được dùng.
- **Hoàn thành khi** chạy xuyên suốt Start → monitor → Pause/Resume → reconnect → renewal → Cancel; kiểm tra riêng budget hold và hard expiry. Ghi build ID, platform, trạng thái sau action, cursor reconnect, sequence/deadline đã xác nhận và kết quả kiểm tra hồi quy. Ngân sách đủ mới cho Runtime gỡ hold. Hard expiry chặn Resume và vẫn cho Cancel.

### Stage 12 — Cấp quyền lại cùng run bằng J14

- [ ] Sau Stage 11 và khi xác minh được cả Backend fresh-session issuance lẫn Runtime J14, tích hợp ba bước prepare → cấp lease/envelope → submit. Gắn nút cấp quyền lại với nhóm còn sống và đã settle hard expiry.
- **Hoàn thành khi** test trên gói mã hóa thật chứng minh cùng group/family, session/key mới và tiếp tục đúng checkpoint. Bao phủ replay cả ba bước, từ chối do quyền/Release, sai package/session, tranh chấp Cancel và process restart.

Phase J ghi nhận một lỗi tranh chấp có sẵn khi bắt đầu hoặc dispatch node trong vòng lặp Product. Khi nghiệm thu, chạy cả workflow vòng lặp với Pause/Resume và gia hạn, lưu bằng chứng từ Runtime để xác định lỗi phát sinh ở lớp nào. [Bằng chứng J13 trong Phase J](../a2matex-docs/phase_j_implementation.md#implementation-sequence)
