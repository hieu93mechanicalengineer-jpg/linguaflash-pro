# Kokoro trên Windows

Trong PowerShell, đặt ba file START_KOKORO.bat, kokoro_worker.py và kokoro.config.json cùng cấp với thư mục .venv trong Kokoro_LinguaFlash. Launcher tìm Python theo thứ tự .venv cạnh file BAT, môi trường đang kích hoạt, rồi %USERPROFILE%\Kokoro_LinguaFlash\.venv. Giữ nguyên môi trường Python 3.11 và bộ nhớ đệm mô hình đã dùng để tạo hai MP3 mẫu.

1. Đăng nhập LinguaFlash bằng tài khoản admin. Mở Quản lý → Cập nhật âm thanh → Kiểm tra / cập nhật → Kokoro → Ghép máy Windows. Chọn Tạo mã mới, rồi Sao chép mã. Nút Hiện mã / Ẩn mã điều khiển ô Machine Token.
2. Mở START_KOKORO.bat bằng chính tài khoản Windows đã cài mô hình và dán mã khi được hỏi. Windows bảo vệ mã bằng DPAPI cho tài khoản hiện tại. Giữ cửa sổ mở trong khi xử lý. Đừng gửi mã trong tin nhắn.
3. Bấm Kiểm tra kết nối hoặc theo dõi Online, số đang chờ, thành công, lỗi ngay trong bảng Kokoro. Nút Tạm dừng cho phép hoàn tất mục đang tạo. Tiếp tục sẽ thử lại cả mục lỗi. Ctrl+C dừng worker. Nếu mất mạng, mở lại trên cùng máy, giữ thư mục .kokoro_pending. Nhiệm vụ dở được nhận lại sau tối đa khoảng ba phút kể từ lần gia hạn cuối.
4. Đợt thử gồm tối đa 5 mục EN và 5 mục ZH. Nghe trên máy tính và điện thoại, kiểm tra giọng, âm đầu/cuối và mục bị lặp trước khi chọn thêm bài. Chọn HeyGen và xác nhận riêng nếu cần dùng nguồn dự phòng.
5. Khi đổi mã, ghép lại trong giao diện admin, chạy START_KOKORO.bat --pair để nhập mã mới. Nếu báo thiếu mô hình, chạy bằng đúng tài khoản Windows và cấu hình cache từng dùng với hai file mẫu. Worker dùng chế độ cache cục bộ.
