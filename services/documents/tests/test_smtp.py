from email import policy
from email.parser import BytesParser
from socket import create_server
from threading import Thread

from app.email_adapter import SmtpMailSender


def test_sender_delivers_pdf_as_mime_attachment_to_local_smtp_capture():
    server = create_server(("127.0.0.1", 0))
    captured = []

    def capture():
        connection, _ = server.accept()
        with connection:
            stream = connection.makefile("rwb")
            stream.write(b"220 capture.local ESMTP\r\n")
            stream.flush()
            while True:
                command = stream.readline()
                if command.upper().startswith(b"EHLO") or command.upper().startswith(b"HELO"):
                    stream.write(b"250-capture.local\r\n250 SIZE 10000000\r\n")
                elif command.upper().startswith(b"MAIL FROM") or command.upper().startswith(b"RCPT TO"):
                    stream.write(b"250 ok\r\n")
                elif command.upper().startswith(b"DATA"):
                    stream.write(b"354 send data\r\n")
                    stream.flush()
                    message = bytearray()
                    while line := stream.readline():
                        if line == b".\r\n":
                            break
                        message.extend(line[1:] if line.startswith(b"..") else line)
                    captured.append(bytes(message))
                    stream.write(b"250 accepted\r\n")
                elif command.upper().startswith(b"QUIT"):
                    stream.write(b"221 bye\r\n")
                    stream.flush()
                    return
                else:
                    stream.write(b"250 ok\r\n")
                stream.flush()

    thread = Thread(target=capture, daemon=True)
    thread.start()
    try:
        SmtpMailSender("127.0.0.1", server.getsockname()[1], "medical-field@localhost").send_pdf(
            "hospital@example.com", "11111111-1111-4111-8111-111111111113", b"%PDF-test",
            "ficha-atendimento.pdf")
    finally:
        server.close()
        thread.join(timeout=2)

    assert len(captured) == 1
    message = BytesParser(policy=policy.default).parsebytes(captured[0])
    attachment = next(message.iter_attachments())
    assert message["To"] == "hospital@example.com"
    assert attachment.get_content_type() == "application/pdf"
    assert attachment.get_filename() == "ficha-atendimento.pdf"
    assert attachment.get_payload(decode=True) == b"%PDF-test"
