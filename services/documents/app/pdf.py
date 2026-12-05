from datetime import datetime
from html import escape
from io import BytesIO
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


LOCAL_ZONE = ZoneInfo("America/Sao_Paulo")


def _text(value):
    if value is None or value == "":
        return "Não informado"
    return escape(str(value))


def _instant(value):
    if not value:
        return "Não informado"
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    local = parsed.astimezone(LOCAL_ZONE)
    offset = local.strftime("%z")
    return f"{local:%d/%m/%Y %H:%M} UTC{offset[:3]}:{offset[3:]}"


def _paragraph(value, style):
    return Paragraph(_text(value), style)


def _header_cells(values, style):
    return [_paragraph(value, style) for value in values]


def _section(title, style):
    return Paragraph(escape(title), style)


def _table(rows, widths):
    table = Table(rows, colWidths=widths, repeatRows=1, hAlign="LEFT")
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#075985")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1F5F9")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    return table


def render_encounter_pdf(encounter):
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=A4, rightMargin=18 * mm, leftMargin=18 * mm,
        topMargin=18 * mm, bottomMargin=18 * mm, title="Ficha de Atendimento", author="Medical-Field")
    base = getSampleStyleSheet()
    title = ParagraphStyle("MedicalTitle", parent=base["Title"], alignment=TA_CENTER,
        textColor=colors.HexColor("#075985"), fontSize=18, leading=22, spaceAfter=8)
    heading = ParagraphStyle("MedicalHeading", parent=base["Heading2"], textColor=colors.HexColor("#075985"),
        fontSize=12, leading=15, spaceBefore=10, spaceAfter=5)
    body = ParagraphStyle("MedicalBody", parent=base["BodyText"], fontSize=9, leading=12)
    small = ParagraphStyle("MedicalSmall", parent=body, fontSize=8, leading=10)
    table_header = ParagraphStyle("MedicalTableHeader", parent=small, textColor=colors.white,
        fontName="Helvetica-Bold")

    person = encounter.get("person") or {}
    story = [Paragraph("Medical-Field", ParagraphStyle("Brand", parent=base["Normal"], alignment=TA_CENTER,
        textColor=colors.HexColor("#64748B"), fontSize=9)), Paragraph("Ficha de Atendimento", title)]
    story.append(_table([
        _header_cells(["Atendimento", encounter.get("id")], table_header),
        [_paragraph("Data e hora", body), _paragraph(_instant(encounter.get("occurredAt")), body)],
        [_paragraph("Situação da identificação", body), _paragraph(person.get("identificationStatus"), body)],
    ], [48 * mm, 126 * mm]))
    story.extend([_section("Pessoa atendida", heading), _table([
        _header_cells(["Nome", person.get("fullName") or "Identificação pendente"], table_header),
        [_paragraph("Data de nascimento", body), _paragraph(person.get("birthDate"), body)],
        [_paragraph("Documento", body), _paragraph(" ".join(filter(None, [person.get("documentKind"), person.get("documentNumber")])), body)],
    ], [48 * mm, 126 * mm])])
    story.extend([_section("Observações", heading), _paragraph(encounter.get("notes"), body)])

    assessments = encounter.get("assessments") or []
    story.append(_section("Sinais vitais e Glasgow", heading))
    assessment_rows = [_header_cells(["Data e hora", "PA sist./diast.", "FC", "FR", "SpO2", "Temp.", "Glasgow E/V/M"], table_header)]
    for item in assessments:
        pressure = "/".join(filter(None, [str(item.get("systolic") or ""), str(item.get("diastolic") or "")])) or "-"
        glasgow = "/".join(filter(None, [str(item.get("glasgowEye") or ""), str(item.get("glasgowVerbal") or ""), str(item.get("glasgowMotor") or "")])) or "-"
        assessment_rows.append([_paragraph(_instant(item.get("observedAt")), small), _paragraph(pressure, small),
            _paragraph(item.get("heartRate") if item.get("heartRate") is not None else "-", small),
            _paragraph(item.get("respiratoryRate") if item.get("respiratoryRate") is not None else "-", small),
            _paragraph(item.get("oxygenSaturation") if item.get("oxygenSaturation") is not None else "-", small),
            _paragraph(item.get("temperature") if item.get("temperature") is not None else "-", small), _paragraph(glasgow, small)])
    if len(assessment_rows) == 1:
        assessment_rows.append([_paragraph("Nenhuma aferição registrada", small)] + [""] * 6)
    story.append(_table(assessment_rows, [30 * mm, 28 * mm, 16 * mm, 16 * mm, 19 * mm, 17 * mm, 28 * mm]))

    triages = encounter.get("triageAssessments") or []
    story.extend([_section("Triagem", heading)])
    triage_rows = [_header_cells(["Protocolo", "Classificação informada", "Data e hora"], table_header)]
    triage_rows.extend([[_paragraph(item.get("protocolCode"), small), _paragraph(item.get("classificationCode"), small),
        _paragraph(_instant(item.get("assessedAt")), small)] for item in triages])
    if len(triage_rows) == 1:
        triage_rows.append([_paragraph("Nenhuma triagem registrada", small), "", ""])
    story.append(_table(triage_rows, [45 * mm, 65 * mm, 64 * mm]))

    administrations = encounter.get("medicationAdministrations") or []
    story.append(_section("Medicamentos administrados", heading))
    medication_rows = [_header_cells(["Medicamento", "Quantidade", "Via", "Data e hora"], table_header)]
    medication_rows.extend([[_paragraph(item.get("medicationLabel"), small),
        _paragraph(f"{item.get('quantity')} {item.get('unit')}", small), _paragraph(item.get("route"), small),
        _paragraph(_instant(item.get("administeredAt")), small)] for item in administrations])
    if len(medication_rows) == 1:
        medication_rows.append([_paragraph("Nenhum medicamento registrado", small), "", "", ""])
    story.append(_table(medication_rows, [58 * mm, 35 * mm, 28 * mm, 53 * mm]))
    story.extend([Spacer(1, 6 * mm), Paragraph("Documento gerado a partir dos dados confirmados pela API clínica.", small)])
    document.build(story)
    return buffer.getvalue()
