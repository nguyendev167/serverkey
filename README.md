# Key Center cục bộ

Bản dựng lại các màn hình seller và reset key của trang mẫu bằng Node.js và SQLite. Cách chạy trực tiếp mặc định dùng địa chỉ 127.0.0.1. Yêu cầu Node.js 24.

Để chạy trên Linux và cập nhật từ GitHub bằng Docker Compose, xem [hướng dẫn triển khai](DEPLOY-LINUX.md).

## Chạy

Từ thư mục ứng dụng, chạy lệnh sau rồi mở địa chỉ mà máy chủ in ra.

```powershell
node server.mjs
```

Cổng mặc định là 4173. Trang người dùng chỉ có đăng nhập. Admin thêm tài khoản tại `/admin/`. Mỗi người dùng có key, thống kê, thương hiệu và cấu hình link riêng. Dữ liệu được lưu trong `data/seller.sqlite`. Biến môi trường `KEY_CENTER_DATA` chọn thư mục dữ liệu khác và `PORT` chọn cổng khác.

Với cơ sở dữ liệu mới, tạo admin đầu tiên bằng lệnh sau trên máy chủ. Lệnh in mật khẩu ngẫu nhiên để bạn lưu và chỉ chạy được khi chưa có admin.

```powershell
node admin.mjs admin
```

Sau đó đăng nhập tại `http://127.0.0.1:4173/admin/` và thêm tài khoản seller. Trang seller nằm tại `http://127.0.0.1:4173/seller/`.

Khi nâng cấp từ bản một tài khoản, hệ thống sao lưu SQLite trước khi chuyển đổi, giữ mật khẩu và dữ liệu cũ, đồng thời chuyển tài khoản hiện có thành admin đầu tiên. Bản sao lưu mang tên `seller.before-admin-*.sqlite` trong thư mục dữ liệu.

## Chức năng

- Tổng quan hiển thị số liệu từ cơ sở dữ liệu cục bộ.
- Mục Key hỗ trợ tạo, tìm, lọc, phân trang, sao chép, gỡ thiết bị và thu hồi từng key hoặc nhiều key. Cột key trong danh sách seller và chi tiết tài khoản admin chỉ hiện `••••` cùng 10 ký tự cuối; thao tác sao chép vẫn lấy key đầy đủ. Sau khi tạo, khung **Key vừa tạo** hiện toàn bộ lượt vừa tạo, mỗi key một dòng, kèm số lượng và nút sao chép tất cả hoặc tải file `.txt`. Khung này hiện đầy đủ cả khi danh sách đang lọc hoặc phân trang và chỉ được giữ trong trang đang mở.
- Nút **Chi tiết** mở trang chỉnh trạng thái cho phép/tạm ngưng/thu hồi, đổi thời gian còn lại và reset thiết bị. Xem [hướng dẫn chi tiết key](KEY-DETAILS.md).
- Mục Link nhận key tạo link dạng `/get.php?s=TENTAIKHOAN`. Người dùng bắt đầu vượt link qua dịch vụ đã cấu hình và quay về bằng cùng trình duyệt để nhận key. Mỗi lượt cấp một key, các lần thử lại cùng lượt trả về key đó.
- Key mới có dạng `TENTAIKHOAN-day-ABC123XYZ9`, `TENTAIKHOAN-week-ABC123XYZ9` hoặc `TENTAIKHOAN-month-ABC123XYZ9`. Tiền tố là tên tài khoản viết hoa, phần thời hạn viết thường; đuôi có 10 ký tự ngẫu nhiên, gồm chữ hoa và số. Các thời hạn khác dùng nhãn như `6h` hoặc `3day`. Key cũ tiếp tục được tra cứu bình thường.
- Sau khi vượt link, trang tự hiện màn **Lấy key thành công** với thương hiệu, key và nút sao chép. Trang web không kích hoạt hay gắn thiết bị; thời hạn chỉ bắt đầu khi client xác thực lần đầu qua `POST /api/activate`. Trang kích hoạt bằng trình duyệt đã được bỏ.
- Trang `/resetkey/` gỡ liên kết thiết bị và giữ nguyên thời điểm hết hạn. Key đã thu hồi hoặc hết hạn không thể kích hoạt lại.
- Giao diện menu cho phép đặt tên, logo và màu, xem trước rồi lưu. Tài khoản cho phép đổi mật khẩu và đăng xuất.
- Trang admin có thống kê key toàn hệ thống và theo tài khoản, tìm tài khoản và xem danh sách key. Admin có thể thêm tài khoản seller, sửa tên đăng nhập, thương hiệu, màu, logo, thời hạn key và trạng thái link, đặt lại mật khẩu, khóa/mở tài khoản, thu hồi key và gỡ thiết bị. Các danh sách có phân trang.
- Khóa tài khoản sẽ ngắt phiên đăng nhập, chặn đăng nhập mới và tạm dừng cấp, kích hoạt, đặt lại thiết bị cho key của tài khoản đó. Đặt lại mật khẩu sẽ ngắt các phiên cũ của tài khoản đó. Tài khoản admin luôn được giữ hoạt động.

Lần đầu, danh sách key trống, số liệu bằng 0, link nhận key tắt, thời hạn tạo key mặc định 24 giờ và chưa đặt thương hiệu riêng. Hệ thống xác thực ứng dụng khách của trang gốc chưa được tích hợp.

## Phiên đăng nhập web

Admin và seller dùng phiên stateful, hết hạn sau 15 phút không thao tác và tối đa 1 giờ kể từ đăng nhập. Đăng xuất, đổi mật khẩu hoặc khóa tài khoản thu hồi phiên trên server. Xem [hướng dẫn phiên web](WEB-SESSIONS.md) về cookie, nhiều tab và khác biệt với stateless.

Khi cập nhật, các phiên cũ cần đăng nhập lại một lần. Bản sao lưu nâng cấp có tên `seller.before-web-sessions-*.sqlite`.

## API xác thực key cho client

Xem [hướng dẫn sử dụng API](API-CLIENT.md) để gửi key, mã cài đặt, đọc kết quả và xử lý lỗi.

## Kết nối dịch vụ vượt link

Trong **Link nhận key**, chọn **VuotLink.pro**, nhập token API rồi lưu cấu hình. URL API và phản hồi `shortenedUrl` được cấu hình sẵn theo tài liệu VuotLink. Bấm **Kiểm tra cấu hình đã lưu** để kiểm tra kết nối thực tế.

Nút **+ Thêm** cho phép thêm dịch vụ GET JSON khác bằng tên và địa chỉ website. Cấu hình `/api?api={token}&url={url}` được tạo tự động. Dịch vụ có địa chỉ API khác có thể khai báo URL mẫu trong **API nâng cao** khi thêm. Các trường link phổ biến được nhận dạng tự động, phản hồi có nhiều link khác nhau sẽ được báo lỗi để tránh chọn nhầm URL đích.

Token được lưu trong SQLite và chỉ được giữ khi lưu lại cùng dịch vụ. Chuyển sang dịch vụ khác yêu cầu nhập token của dịch vụ đó. Danh sách dịch vụ tùy chỉnh thuộc riêng từng tài khoản. Cấu hình API cũ được giữ khi nâng cấp, bản sao lưu mang tên `seller.before-shortener-services-*.sqlite`.

Người dùng nhận link từ API, hoàn thành các bước của dịch vụ rồi quay về bằng cùng trình duyệt trong 15 phút. Nếu thoát sớm, link đang dở được hiện dưới nút bắt đầu để tiếp tục trong thời gian còn lại; thao tác tiếp tục không gia hạn lượt. Mã quay về được ràng buộc với trình duyệt và chỉ cấp một key. Dịch vụ vượt link chịu trách nhiệm thực hiện nhiệm vụ và trả người dùng về URL đích. Bản này dùng API GET trả JSON, chưa có xác minh nhiệm vụ bằng webhook riêng của từng nhà cung cấp.

## Thống kê

Nút **Xem thống kê** mở trang thống kê 7, 30 hoặc 90 ngày, có biểu đồ tương tác, bảng theo ngày và xuất CSV. Biểu đồ dùng múi giờ UTC+7, kích hoạt chỉ tính lần đầu. Các thẻ trạng thái hiển thị tất cả key hiện có. Kiểm tra gần đây tính số lần kích hoạt/kiểm tra key thành công trong ngày.

Số lượng key tạo, key nhận và lần kích hoạt cũ được tính từ dữ liệu key đang lưu. Bộ đếm mở trang, bắt đầu, quay về, lỗi và kiểm tra bắt đầu từ lúc cập nhật bản này. Giao diện hiển thị mốc bắt đầu ghi nhận khi khoảng đã chọn có dữ liệu lịch sử chưa được theo dõi. Tỷ lệ nhận key tính trên những lượt bắt đầu trong khoảng đã chọn.

Khi nâng cấp cơ sở dữ liệu cũ, hệ thống tạo bản sao lưu `seller.before-statistics-*.sqlite` trước khi thêm các bảng mới.

## Chia sẻ bản đồ

Mở trang ShareMap tại `/sharemap/` trên website và nhập mã chia sẻ 4 chữ số. Người có mã có thể xem phiên đang hoạt động.

Server hỗ trợ các đường dẫn `/api/sharemap/` và `/sharemap/api/*.php` trong Node.js. Khi tạo phiên, client gửi `key` đã kích hoạt và `device` đã đăng ký. Máy chủ trả mã xem và token riêng để cập nhật hoặc đóng phiên. Không đưa token vào đường dẫn xem. Yêu cầu tạo phiên trống của bản thử cục bộ không dùng được trên VPS.

Phiên ngừng hoạt động khi quá 15 giây không có cập nhật. Các bảng SQLite cho ShareMap được tạo tự động khi khởi động. Docker đóng gói trang xem cùng các mô-đun server. Quy trình triển khai vẫn dùng [hướng dẫn Linux](DEPLOY-LINUX.md).

## Kiểm tra

```powershell
node --test server.test.mjs flows.test.mjs sharemap.test.mjs web-sessions.test.mjs key-details.test.mjs rollback.test.mjs
```

Bài kiểm tra dùng cổng và cơ sở dữ liệu tạm riêng, kiểm tra phân quyền admin/seller, cách ly dữ liệu giữa tài khoản, vòng đời key và chuyển đổi dữ liệu cũ kèm sao lưu.

## Sửa và quay lại bản trước

Xem [hướng dẫn repush và rollback](PUSH-ROLLBACK.md). Đợt thêm chi tiết key có bản sao lưu SQLite trước nâng cấp và mốc Git riêng để đối chiếu hoặc hoàn tác.
