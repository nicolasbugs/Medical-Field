from email.message import EmailMessage
import smtplib


class SmtpMailSender:
    def __init__(self, host, port, sender):
        self.host = host
        self.port = port
        self.sender = sender

    def send_pdf(self, recipient, encounter_id, pdf_bytes, filename):
        message = EmailMessage()
        message["From"] = self.sender
        message["To"] = recipient
        message["Subject"] = f"Ficha do atendimento {encounter_id}"
        message.set_content("A ficha do atendimento confirmado segue em anexo.")
        message.add_attachment(pdf_bytes, maintype="application", subtype="pdf", filename=filename)
        with smtplib.SMTP(self.host, self.port, timeout=10) as server:
            server.send_message(message)
