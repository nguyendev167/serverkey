# Phiên đăng nhập web

Phạm vi gồm trang admin và seller. API nhập key của client tiếp tục dùng hợp đồng trong [API-CLIENT.md](API-CLIENT.md).

## Cách hoạt động

Web dùng phiên **stateful** trong SQLite. Trình duyệt giữ cookie `kc_session` ngẫu nhiên 256 bit. Cơ sở dữ liệu chỉ lưu SHA-256 của mã phiên. Mỗi lần truy cập chức năng quản lý, server kiểm tra phiên và trạng thái tài khoản.

| Quy tắc | Hành vi |
| --- | --- |
| Không có yêu cầu quản lý hợp lệ trong 15 phút | Phiên hết hiệu lực và phải đăng nhập lại. |
| Đã đăng nhập đủ 1 giờ | Phiên hết hiệu lực dù vẫn hoạt động. |
| Có yêu cầu quản lý hợp lệ | Gia hạn thời gian chờ tối đa 15 phút, luôn giới hạn bởi mốc 1 giờ ban đầu. |
| Đăng nhập lại | Cấp mã mới và thu hồi mã phiên đang có trong cookie của trình duyệt đó. |
| Đăng xuất | Xóa phiên trên server và xóa cookie. |
| Đổi mật khẩu | Thu hồi các phiên của tài khoản, cấp phiên mới cho thao tác đổi mật khẩu do chính tài khoản thực hiện. |
| Admin đặt lại mật khẩu hoặc khóa tài khoản | Thu hồi phiên của tài khoản bị tác động. |

Cookie có `HttpOnly`, `SameSite=Strict` và `Path=/`. Khi `APP_ORIGIN` là HTTPS, cookie có thêm `Secure`. `Max-Age` tối đa là 900 giây và giảm khi gần mốc hết hạn tuyệt đối. Mã phiên không được đưa vào localStorage, sessionStorage hoặc URL.

Mỗi yêu cầu được bảo vệ đều được server kiểm tra. Chỉ để trang mở không gia hạn phiên. Dữ liệu phiên đã hết hạn được dọn khi server xử lý phiên hoặc tạo phiên mới.

## Giao diện và nhiều tab

Server trả `X-Session-TTL` theo giây và `X-Session-Expires` theo Unix timestamp. Giao diện dùng thời gian còn lại để kiểm tra trạng thái khi tới hạn, đồng thời kiểm tra lại khi người dùng quay về tab. Phiên không còn hợp lệ sẽ chuyển tới trang đăng nhập tương ứng.

`GET /api/session` trả `{"authenticated":true}` hoặc `{"authenticated":false}`. Yêu cầu này **không gia hạn phiên**. Các tab cùng cookie có thể đọc thời hạn mới khi một tab khác vừa thao tác trên web. Kiểm tra nền không giữ người dùng đăng nhập vô hạn.

Đồng hồ và bộ đếm trên trình duyệt hỗ trợ giao diện. Server quyết định quyền truy cập. Trình duyệt có thể trì hoãn bộ đếm khi máy ngủ hoặc tab ở nền, nhưng yêu cầu tới chức năng quản lý vẫn bị từ chối khi phiên hết hạn.

## Stateful và stateless

| Thuộc tính | Stateful đang dùng | Stateless bằng token ký |
| --- | --- | --- |
| Dữ liệu phiên | Lưu trên server, cookie chỉ mang mã ngẫu nhiên. | Token mang thông tin và thời hạn có chữ ký. |
| Thu hồi một phiên | Xóa phiên trên server có hiệu lực cho yêu cầu tiếp theo. | Token đã cấp thường còn hiệu lực đến hạn nếu không bổ sung kiểm tra hoặc danh sách thu hồi. |
| Đổi mật khẩu, khóa tài khoản | Server kiểm tra và thu hồi ngay. | Cần thiết kế cơ chế thu hồi đồng bộ. |
| Lựa chọn cho web hiện tại | Được triển khai cho admin và seller. | Được giải thích để đối chiếu, chưa thêm chế độ JWT. |

Stateful được chọn cho web quản trị vì có yêu cầu thu hồi phiên và SQLite sẵn có. Không cần thêm khóa ký token vào cấu hình triển khai này.

## Khi cập nhật

Dữ liệu phiên web được thêm ở bước nâng schema 4 lên 5. Schema hiện tại là 6 và giữ các quy tắc phiên này. Server sao lưu SQLite hiện có vào `seller.before-web-sessions-<id>.sqlite` trước khi thêm dữ liệu thời điểm tạo và hoạt động của phiên.

Phiên cũ được đánh dấu hết hiệu lực vì chưa có thời điểm tạo để áp dụng giới hạn mới. Người đang đăng nhập cần đăng nhập lại một lần sau cập nhật. Tài khoản, mật khẩu, key và cấu hình dịch vụ được giữ nguyên. Chạy nâng cấp lại không tạo thêm bản sao lưu cho cùng bước đã hoàn thành.

Khi nâng cấp từ phiên bản cũ hơn, bước sao lưu của phiên bản tương ứng vẫn được giữ và dữ liệu đi thẳng lên schema 5.

Các giới hạn được đặt tên tại `WEB_IDLE_SECONDS` và `WEB_MAX_SECONDS` trong [web-sessions.mjs](web-sessions.mjs).

## Kiểm tra

```powershell
node --test server.test.mjs flows.test.mjs sharemap.test.mjs web-sessions.test.mjs
```

Các kiểm thử dùng cơ sở dữ liệu và cổng tạm riêng, kiểm tra hai vai trò, giới hạn chờ, giới hạn tuyệt đối, gia hạn không vượt trần, đăng xuất, đổi mật khẩu, từ chối cookie sai, nâng cấp có sao lưu và giữ phiên hợp lệ qua lần khởi động lại server.
