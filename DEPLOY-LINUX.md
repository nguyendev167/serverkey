# Chạy Key Center trên Linux bằng Docker

Máy Linux cần Git, Docker Engine và Docker Compose v2 có hỗ trợ tùy chọn `--wait`.

Quy trình cập nhật là sửa mã trên máy cá nhân, commit/push lên GitHub, rồi chạy `update.sh` trên Linux. Script kéo nhánh Git đang được checkout, build image mới, khởi động web và chờ kiểm tra sức khỏe thành công.

## Đưa mã lên GitHub

Mã ứng dụng nằm ở thư mục gốc của repository [nguyendev167/serverkey](https://github.com/nguyendev167/serverkey). File `.env` chứa cấu hình riêng và thư mục `data/` đã được bỏ qua bởi Git.

## Cài lần đầu trên Linux

Clone repository rồi chuyển vào thư mục ứng dụng.

```sh
git clone https://github.com/nguyendev167/serverkey.git
cd serverkey
cp .env.example .env
nano .env
```

Ví dụ máy Linux có IP `203.0.113.10` và dùng cổng 4173 thì nội dung `.env` như sau. Thay IP ví dụ bằng IP thật của máy.

```dotenv
APP_ORIGIN=http://203.0.113.10:4173
WEB_PORT=4173
BIND_ADDRESS=0.0.0.0
```

Khởi động web và tạo admin đầu tiên.

```sh
docker compose up -d --build --wait --wait-timeout 120
docker compose exec web node admin.mjs admin
```

Lệnh tạo admin in ra mật khẩu ngẫu nhiên. Lưu mật khẩu rồi đăng nhập tại `http://203.0.113.10:4173/admin/`. Admin cấp tài khoản seller trong trang quản trị. Người dùng truy cập `http://203.0.113.10:4173/seller/`.

Cổng được chọn cần truy cập được từ máy của bạn theo cấu hình mạng hiện có trên Linux.

## Cập nhật sau mỗi lần push

Tại thư mục gốc của repository trên Linux, chạy lệnh sau.

```sh
sh update.sh
```

Script chạy `git pull --ff-only`, build image mới và thay container. Tài khoản, key, cấu hình và các bản sao lưu SQLite nằm trong volume `key-center_database` và được dùng tiếp qua mỗi lần cập nhật. Lệnh kết thúc thành công khi web trả về trạng thái khỏe.

Khi dịch vụ Docker khởi động lại trên Linux, chính sách `restart: unless-stopped` khởi động lại container đã được bật trước đó.

## Dùng tên miền HTTPS

Khi đã có reverse proxy cấp HTTPS trên máy, đặt `APP_ORIGIN` đúng địa chỉ người dùng mở, ví dụ `https://keys.example.com`, và đặt `BIND_ADDRESS=127.0.0.1`. Reverse proxy chuyển tiếp tới `http://127.0.0.1:4173` và giữ nguyên header `Host` của tên miền. Sau khi đổi `.env`, áp dụng bằng `docker compose up -d --wait`.

Web dùng `APP_ORIGIN` để xác nhận host/origin của trình duyệt. Khi địa chỉ là HTTPS, cookie đăng nhập có thuộc tính `Secure`.

## Xem trạng thái

Chạy trong thư mục `serverkey`.

```sh
docker compose ps
docker compose logs --tail 100 web
```

Image dùng Node.js 24, chạy bằng người dùng `node` và chỉ chứa mã chạy web cùng tài nguyên giao diện. Dữ liệu SQLite và cấu hình `.env` được loại khỏi build context.
