import React from "react";
import { QRCodeSVG } from "qrcode.react";
import { UserCheck } from "lucide-react";
import {
  DEFAULT_BNCC_LOGO_PATH,
  DEFAULT_COLLEGE_LOGO_PATH,
  formatSignatoryHeading,
  resolveCertificateQrUrl,
} from "../../lib/certificateTemplates";
import { resolveMediaUrl } from "../../lib/api";
import type { CertificateDraftData, CertificateTemplate } from "../../types/certificate";

export interface CertificateRendererProps {
  draft: CertificateDraftData;
  template?: Partial<CertificateTemplate>;
  certificateId?: string;
  isRevoked?: boolean;
  scale?: number;
  className?: string;
  id?: string;
}

/**
 * Exact visual replica of the official Cox's Bazar City College BNCC
 * Certificate of Endorsement (1123px × 794px A4 Landscape proportions).
 * Uses explicit hex/rgb colors to guarantee 100% consistent Canvas/PDF rendering.
 */
export const CertificateRenderer = React.forwardRef<HTMLDivElement, CertificateRendererProps>(
  function CertificateRenderer(
    { draft, template, certificateId, isRevoked = false, scale = 1, className = "", id },
    ref
  ) {
    const outerBorderColor = template?.outerBorderColor || "#1D4ED8";
    const innerBorderColor = template?.innerBorderColor || "#111827";
    const headerDividerColor = template?.headerDividerColor || "#15803D";
    const titleUnderlineColor = template?.titleUnderlineColor || "#1D4ED8";

    const collegeLogo = resolveMediaUrl(
      draft.collegeLogoUrl || template?.collegeLogoUrl || DEFAULT_COLLEGE_LOGO_PATH
    );
    const bnccLogo = resolveMediaUrl(
      draft.bnccLogoUrl || template?.bnccLogoUrl || DEFAULT_BNCC_LOGO_PATH
    );
    const cadetPhotoSrc = resolveMediaUrl(draft.cadetPhotoUrl);
    const signatureSrc = resolveMediaUrl(draft.authorizedSignatureUrl);

    const mainHeading =
      draft.headerMainHeading || template?.headerMainHeading || "BANGLADESH NATIONAL CADET CORPS";
    const institutionHeading =
      draft.headerInstitutionName ||
      template?.headerInstitutionName ||
      "Cox’s Bazar City College BNCC Platoon (Army Wing)";
    const unitHeading =
      draft.headerUnitInfo ||
      template?.headerUnitInfo ||
      "15th BNCC Battalion | Karnaphuli Regiment";
    const certTitle =
      draft.certificateTitle || template?.certificateTitle || "CERTIFICATE OF ENDORSEMENT";

    const paragraphs = String(draft.certificateBody || "")
      .split(/\n\s*\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    // Auto-adjust body typography cleanly so long or custom admin edits still fit on 1 landscape page
    const totalCharLen = String(draft.certificateBody || "").length;
    const baseBodyFont = Number(template?.bodyFontSizePx) || 12.6;
    const computedFontSize =
      totalCharLen > 1650
        ? Math.max(9.6, baseBodyFont - 2.6)
        : totalCharLen > 1350
        ? Math.max(10.4, baseBodyFont - 1.6)
        : totalCharLen > 1100
        ? Math.max(11.2, baseBodyFont - 0.8)
        : baseBodyFont;

    const computedParagraphGap = totalCharLen > 1350 ? 6 : 9;
    const computedLineHeight = totalCharLen > 1450 ? 1.36 : 1.44;

    const origin =
      typeof window !== "undefined" && window.location?.origin
        ? window.location.origin
        : "https://cbcc-bncc.portal";
    const qrTarget = resolveCertificateQrUrl({
      draft,
      certificateId: certificateId && certificateId !== "PREVIEW" ? certificateId : "PREVIEW",
      origin,
    });

    const formattedIssueDate = (() => {
      const raw = String(draft.issueDate || "").trim();
      if (!raw) return "Pending";
      const parsed = new Date(raw);
      if (Number.isNaN(parsed.getTime())) return raw;
      return parsed.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    })();

    const showQr = template?.showQrCode !== false;
    const showSerial = template?.showSerialNumber !== false;

    const sheetContent = (
      <div
        ref={ref}
        id={id}
        style={{
          width: "1123px",
          height: "794px",
          backgroundColor: "#FFFFFF",
          color: "#111827",
          padding: "16px",
          boxSizing: "border-box",
          position: "relative",
          fontFamily:
            "'Noto Sans Bengali', 'Hind Siliguri', 'Times New Roman', Georgia, serif",
          userSelect: "none",
        }}
      >
        {/* Outer Blue Decorative Border */}
        <div
          style={{
            width: "100%",
            height: "100%",
            border: `4px solid ${outerBorderColor}`,
            padding: "5px",
            boxSizing: "border-box",
            backgroundColor: "#FFFFFF",
          }}
        >
          {/* Subtle accent frame inside blue border */}
          <div
            style={{
              width: "100%",
              height: "100%",
              border: `1.5px solid ${outerBorderColor}`,
              padding: "4px",
              boxSizing: "border-box",
            }}
          >
            {/* Black Inner Border */}
            <div
              style={{
                width: "100%",
                height: "100%",
                border: `2.5px solid ${innerBorderColor}`,
                padding: "20px 34px 18px 34px",
                boxSizing: "border-box",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                position: "relative",
                backgroundColor: "#FFFFFF",
              }}
            >
              {/* Faint Official Watermark */}
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  pointerEvents: "none",
                  opacity: 0.045,
                  zIndex: 0,
                }}
              >
                <img
                  src={bnccLogo}
                  alt=""
                  data-cert-role="watermark"
                  style={{ width: "330px", height: "330px", objectFit: "contain" }}
                />
              </div>

              {isRevoked && (
                <div
                  style={{
                    position: "absolute",
                    inset: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    pointerEvents: "none",
                    zIndex: 20,
                  }}
                >
                  <div
                    style={{
                      transform: "rotate(-22deg)",
                      border: "6px solid rgba(220, 38, 38, 0.72)",
                      color: "rgba(220, 38, 38, 0.72)",
                      fontSize: "58px",
                      fontWeight: 900,
                      letterSpacing: "8px",
                      padding: "10px 44px",
                      borderRadius: "8px",
                      backgroundColor: "rgba(255,255,255,0.75)",
                    }}
                  >
                    REVOKED
                  </div>
                </div>
              )}

              {/* HEADER SECTION */}
              <div style={{ position: "relative", zIndex: 2 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "16px",
                    paddingBottom: "10px",
                  }}
                >
                  {/* Top-Left College Official Logo */}
                  <div
                    style={{
                      width: "92px",
                      height: "92px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <img
                      src={collegeLogo}
                      alt="Cox's Bazar City College Official Logo"
                      data-cert-role="logo"
                      style={{
                        maxWidth: "88px",
                        maxHeight: "88px",
                        objectFit: "contain",
                      }}
                    />
                  </div>

                  {/* Center Institutional Headings */}
                  <div style={{ flex: 1, textAlign: "center", padding: "0 8px" }}>
                    <h1
                      style={{
                        margin: 0,
                        fontSize: "24px",
                        fontWeight: 800,
                        letterSpacing: "0.7px",
                        color: "#0F172A",
                        lineHeight: 1.18,
                        fontFamily: "'Georgia', 'Times New Roman', serif",
                        textTransform: "uppercase",
                      }}
                    >
                      {mainHeading}
                    </h1>
                    <p
                      style={{
                        margin: "3px 0 0 0",
                        fontSize: "16.5px",
                        fontWeight: 700,
                        color: "#1E293B",
                        lineHeight: 1.25,
                      }}
                    >
                      {institutionHeading}
                    </p>
                    <p
                      style={{
                        margin: "2px 0 0 0",
                        fontSize: "13.5px",
                        fontWeight: 600,
                        color: "#334155",
                        lineHeight: 1.25,
                      }}
                    >
                      {unitHeading}
                    </p>
                  </div>

                  {/* Top-Right Official BNCC Logo */}
                  <div
                    style={{
                      width: "92px",
                      height: "92px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <img
                      src={bnccLogo}
                      alt="Bangladesh National Cadet Corps Official Logo"
                      data-cert-role="logo"
                      style={{
                        maxWidth: "88px",
                        maxHeight: "88px",
                        objectFit: "contain",
                      }}
                    />
                  </div>
                </div>

                {/* Thin Green Horizontal Separator */}
                <div
                  style={{
                    height: "2.5px",
                    width: "100%",
                    backgroundColor: headerDividerColor,
                    marginTop: "2px",
                  }}
                />

                {/* CERTIFICATE TITLE */}
                <div style={{ textAlign: "center", marginTop: "12px", marginBottom: "10px" }}>
                  <span
                    style={{
                      display: "inline-block",
                      fontSize: `${Number(template?.titleFontSizePx) || 26}px`,
                      fontWeight: 800,
                      letterSpacing: "1.4px",
                      textTransform: "uppercase",
                      fontFamily: "'Georgia', 'Times New Roman', serif",
                      color: "#0F172A",
                      borderBottom: `2px solid ${titleUnderlineColor}`,
                      paddingBottom: "3px",
                    }}
                  >
                    {certTitle}
                  </span>
                </div>
              </div>

              {/* BODY + RIGHT-SIDE CADET PHOTO */}
              <div
                style={{
                  position: "relative",
                  zIndex: 2,
                  display: "flex",
                  gap: "24px",
                  alignItems: "flex-start",
                  flex: 1,
                  paddingTop: "4px",
                  overflow: "hidden",
                }}
              >
                {/* Justified Body Text */}
                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    gap: `${computedParagraphGap}px`,
                    fontSize: `${computedFontSize}px`,
                    lineHeight: computedLineHeight,
                    color: "#111827",
                    textAlign: "justify",
                    fontFamily:
                      "'Times New Roman', 'Noto Sans Bengali', Georgia, serif",
                    fontWeight: 500,
                  }}
                >
                  {paragraphs.map((para, idx) => (
                    <p
                      key={idx}
                      style={{
                        margin: 0,
                        textAlign: "justify",
                        letterSpacing: "0.1px",
                      }}
                    >
                      {para}
                    </p>
                  ))}
                </div>

                {/* Right-Side Cadet Photograph & Compact Identity Block */}
                <div
                  style={{
                    width: "148px",
                    flexShrink: 0,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: "6px",
                    paddingTop: "2px",
                  }}
                >
                  <div
                    style={{
                      width: "138px",
                      height: "168px",
                      border: "2px solid #1E293B",
                      padding: "3px",
                      backgroundColor: "#F8FAFC",
                      boxSizing: "border-box",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      overflow: "hidden",
                    }}
                  >
                    {cadetPhotoSrc ? (
                      <img
                        src={cadetPhotoSrc}
                        alt={draft.cadetNameEnglish || "Cadet Photograph"}
                        data-cert-role="cadet-photo"
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                          objectPosition: "center top",
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: "100%",
                          height: "100%",
                          backgroundColor: "#E2E8F0",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          justifyContent: "center",
                          padding: "8px",
                          textAlign: "center",
                          color: "#475569",
                        }}
                      >
                        <UserCheck style={{ width: "34px", height: "34px", marginBottom: "6px" }} />
                        <span
                          style={{
                            fontSize: "9.5px",
                            fontWeight: 700,
                            letterSpacing: "0.4px",
                            textTransform: "uppercase",
                          }}
                        >
                          Photo Not Uploaded
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Subtle Cadet Metadata Pill Under Photo */}
                  <div
                    style={{
                      width: "138px",
                      border: "1px solid #CBD5E1",
                      backgroundColor: "#F8FAFC",
                      padding: "5px 6px",
                      textAlign: "center",
                      boxSizing: "border-box",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "9.5px",
                        fontWeight: 700,
                        color: "#0F172A",
                        textTransform: "uppercase",
                        lineHeight: 1.25,
                      }}
                    >
                      {draft.cadetRank || "Cadet"}
                    </div>
                    <div
                      style={{
                        fontSize: "9px",
                        fontWeight: 600,
                        color: "#334155",
                        marginTop: "2px",
                        wordBreak: "break-word",
                      }}
                    >
                      NO: {draft.cadetNumber || "N/A"}
                    </div>
                    {draft.cadetNameBangla && (
                      <div
                        style={{
                          fontSize: "9.5px",
                          fontWeight: 600,
                          color: "#1E293B",
                          marginTop: "2px",
                          fontFamily: "'Noto Sans Bengali', 'Hind Siliguri', sans-serif",
                        }}
                      >
                        {draft.cadetNameBangla}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* BOTTOM FOOTER: LEFT VERIFICATION/QR + RIGHT SIGNATURE & SEAL */}
              <div
                style={{
                  position: "relative",
                  zIndex: 2,
                  display: "flex",
                  alignItems: "flex-end",
                  justifyContent: "space-between",
                  paddingTop: "10px",
                  marginTop: "4px",
                }}
              >
                {/* Bottom-Left: QR Code, Serial Number, Issue Date */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "flex-end",
                    gap: "12px",
                  }}
                >
                  {showQr && (
                    <div
                      style={{
                        border: "1px solid #CBD5E1",
                        padding: "4px",
                        backgroundColor: "#FFFFFF",
                        lineHeight: 0,
                      }}
                    >
                      <QRCodeSVG
                        value={qrTarget}
                        size={64}
                        level="M"
                        bgColor="#FFFFFF"
                        fgColor="#0F172A"
                      />
                    </div>
                  )}
                  <div
                    style={{
                      fontSize: "10px",
                      color: "#334155",
                      lineHeight: 1.45,
                      fontFamily: "'Inter', system-ui, sans-serif",
                    }}
                  >
                    {showSerial && (
                      <div>
                        <span style={{ fontWeight: 700, color: "#0F172A" }}>SERIAL NO:</span>{" "}
                        <span style={{ fontFamily: "monospace", fontWeight: 700 }}>
                          {draft.serialNumber || "PENDING APPROVAL"}
                        </span>
                      </div>
                    )}
                    <div>
                      <span style={{ fontWeight: 700, color: "#0F172A" }}>ISSUE DATE:</span>{" "}
                      <span>{formattedIssueDate}</span>
                    </div>
                    {certificateId && certificateId !== "PREVIEW" && (
                      <div>
                        <span style={{ fontWeight: 700, color: "#0F172A" }}>VERIFY ID:</span>{" "}
                        <span style={{ fontFamily: "monospace" }}>{certificateId}</span>
                      </div>
                    )}
                    <div style={{ fontSize: "9px", color: "#64748B", marginTop: "1px" }}>
                      Scan QR or visit /verify-certificate to authenticate
                    </div>
                  </div>
                </div>

                {/* Bottom-Right: Authorized Signatory Block */}
                <div
                  style={{
                    width: "305px",
                    textAlign: "center",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                  }}
                >
                  {/* Signature Image or Designated Signing Area */}
                  <div
                    style={{
                      height: "46px",
                      width: "210px",
                      display: "flex",
                      alignItems: "flex-end",
                      justifyContent: "center",
                      borderBottom: "1.5px solid #1E293B",
                      marginBottom: "5px",
                      paddingBottom: "3px",
                    }}
                  >
                    {signatureSrc && (
                      <img
                        src={signatureSrc}
                        alt="Authorized Signature"
                        data-cert-role="signature"
                        style={{
                          maxHeight: "40px",
                          maxWidth: "180px",
                          objectFit: "contain",
                        }}
                      />
                    )}
                  </div>

                  <div
                    style={{
                      fontSize: "12.5px",
                      fontWeight: 800,
                      color: "#0F172A",
                      letterSpacing: "0.35px",
                      lineHeight: 1.25,
                    }}
                  >
                    {formatSignatoryHeading(draft.authorizedPersonName)}
                  </div>
                  <div
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#1E293B",
                      letterSpacing: "0.3px",
                      textTransform: "uppercase",
                      lineHeight: 1.25,
                    }}
                  >
                    {draft.authorizedPersonDesignation || "PLATOON COMMANDER"}
                  </div>
                  <div
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      color: "#334155",
                      textTransform: "uppercase",
                      lineHeight: 1.25,
                    }}
                  >
                    {draft.authorizedOrganizationLine1 || "COX’S BAZAR CITY COLLEGE BNCC"}
                  </div>
                  <div
                    style={{
                      fontSize: "10.5px",
                      fontWeight: 700,
                      color: "#334155",
                      textTransform: "uppercase",
                      lineHeight: 1.25,
                    }}
                  >
                    {draft.authorizedOrganizationLine2 || "PLATOON (ARMY WING)"}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );

    if (scale === 1) {
      return <div className={className}>{sheetContent}</div>;
    }

    return (
      <div
        className={className}
        style={{
          width: `${Math.round(1123 * scale)}px`,
          height: `${Math.round(794 * scale)}px`,
          overflow: "hidden",
          position: "relative",
        }}
      >
        <div
          style={{
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            width: "1123px",
            height: "794px",
          }}
        >
          {sheetContent}
        </div>
      </div>
    );
  }
);
