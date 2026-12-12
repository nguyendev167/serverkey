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
- Mục Key hỗ trợ tạo, tìm, lọc, phân trang, sao chép, gỡ thiết bị và thu hồi từng key hoặc nhiều key.
- Mục Link nhận key cấp link trực tiếp trên máy này. Mỗi lượt nhận tạo một key. Người dùng có thể kích hoạt key trong trình duyệt tại `/activate/`. Mỗi key gắn với một mã thiết bị của trình duyệt. Xóa dữ liệu trình duyệt sẽ thay mã này.
- Trang `/resetkey/` gỡ liên kết thiết bị và giữ nguyên thời điểm hết hạn. Key đã thu hồi hoặc hết hạn không thể kích hoạt lại.
- Giao diện menu cho phép đặt tên, logo và màu, xem trước rồi lưu. Tài khoản cho phép đổi mật khẩu và đăng xuất.
- Trang admin có thống kê key toàn hệ thống và theo tài khoản, tìm tài khoản và xem danh sách key. Admin có thể thêm tài khoản seller, sửa tên đăng nhập, thương hiệu, màu, logo, thời hạn key và trạng thái link, đặt lại mật khẩu, khóa/mở tài khoản, thu hồi key và gỡ thiết bị. Các danh sách có phân trang.
- Khóa tài khoản sẽ ngắt phiên đăng nhập, chặn đăng nhập mới và tạm dừng cấp, kích hoạt, đặt lại thiết bị cho key của tài khoản đó. Đặt lại mật khẩu sẽ ngắt các phiên cũ của tài khoản đó. Tài khoản admin luôn được giữ hoạt động.

Lần đầu, danh sách key trống, số liệu bằng 0, link nhận key tắt, thời hạn tạo key mặc định 24 giờ và chưa đặt thương hiệu riêng. Bản này dùng link trực tiếp. Các nhà cung cấp rút gọn link, nhiệm vụ và hệ thống xác thực của ứng dụng khách trên trang gốc chưa được tích hợp.

## Kiểm tra

```powershell
node --test server.test.mjs
```

Bài kiểm tra dùng cổng và cơ sở dữ liệu tạm riêng, kiểm tra phân quyền admin/seller, cách ly dữ liệu giữa tài khoản, vòng đời key và chuyển đổi dữ liệu cũ kèm sao lưu.
