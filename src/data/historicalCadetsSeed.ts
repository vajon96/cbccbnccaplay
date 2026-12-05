import { CentralCadetRecord } from "../types/centralCadet";
import {
  cleanRawCell,
  computeMissingFields,
  detectDuplicateFlags,
} from "../lib/centralCadetImport";
import { build2026BatchCentralCadets } from "./cadets2026Seed";

/**
 * Exact verbatim 46-line historical TSV dataset supplied for Cox's Bazar City College BNCC Platoon:
 * - Lines 1..13: 2023 Batch (Batch 4) — 12 Cadets
 * - Lines 14..24: 2024 Batch (Batch 5) — 11 Cadets
 * - Lines 26..46: 2025 Batch — 20 Cadets
 * Total = 43 historical cadet records.
 */
const HISTORICAL_RAW_TSV = `Cadet No.\tName\tRank / Status\tBatch / Role\tFather's Name\tMother's Name\tInstitution\tAdditional Notes / Service\tPhoto File\tColumn 10
23154352\tSajon Dey\tEX CADET (Honorably Retired)\tBatch 4 - Ex Platoon In-Charge\tSajib Kumar Dey\tNevi Rani Dey\tCox's Bazar City College\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসরপ্রাপ্ত; প্লাটুন ইন-চার্জ (ব্যাচ ৪)\thttps://cbccbncc.netlify.app/2023/SAJON.jpg\t
23154353\tRishat Akter\tEX CADET (Honorably Retired)\tBatch 2023\tAmin Sharif\tFatema Begum\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/RISHAT.jpg\t
23154355\tShrabonty Chowdhury Srabon\tEX CADET (Honorably Retired)\tBatch 2023\tRatan Chowdhury\tRuma Chowdhury\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/SRABON.jpg\t
23154356\tMahabur Rahman Sifat\tEX CADET (Honorably Retired)\tBatch 2023\tZafor Alam\tAmina Khatun\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/SIFAT.jpg\t
23154358\tNazmul Hasan Rifat\tEX CADET (Honorably Retired)\tBatch 2023\tMansur Alam\tKurshid Begum\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/RIZAT.jpg\t
23154359\tSanimon Nisa Sunny\tEX CADET (Honorably Retired)\tBatch 2023\tAbdur Rahman\tShamima Akter\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/SUNNY.jpg\t
23154361\tRabiullah (Rabi Ullah)\tEX CADET (Honorably Retired)\tBatch 4 - Ex Platoon In-Charge\tNurul Alam\tNurun Nahar Begum\tCox's Bazar City College\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসরপ্রাপ্ত; প্লাটুন ইন-চার্জ (ব্যাচ ৪)\thttps://cbccbncc.netlify.app/2023/RABIUL.jpg\t
23154362\tRaihan Emon\tEX CADET (Honorably Retired)\tBatch 2023\tImran\tJannatul Ferdous\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/EMON.jpg\t
23154366\tKhin Mong U\tEX CADET (Honorably Retired)\tBatch 2023\tU Tun Yain\tAye Hla\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/KHIN MONGU.jpg\t
23154367\tTohidul Hasan Bappy\tEX CADET (Honorably Retired)\tBatch 2023\tShijarul Moshtofa\tShamshunnahar\tCox's Bazar City College\tNow Serving: Bangladesh Police (বাংলাদেশ পুলিশ); প্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2023/BAPPY.jpg\t
23154368\tSayed Arman Nayan\tEX CADET (Honorably Retired)\tBatch 2023\tMohammad Mannan\tJoynab Begum\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/NOYON.jpg\t
23154372\tRittik Barua Hridoy\tEX CADET (Honorably Retired)\tBatch 2023\tAmorshen Barua\tKanu Barua\tCox's Bazar City College\t\thttps://cbccbncc.netlify.app/2023/RITTHIK.jpg\t
24154351\tMd Abdullah Al Mamun\t5\tEX CADET\tCadet\tO+\tMale\t01/01/2007\t01881829386\t01892879862\tmamun@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/mamun.jpg
24154352\tAstafarul Khnam Kaspi\t5\tEX CADET\tCadet\tO+\tMale\t29/05/2004\t01827746597\t01896162487\tkaspi@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/kaspi.jpg
24154353\tM R Kader\t5\tACTIVE - Current Platoon In-Charge\tCadet Sergeant\tA+\tMale\t05/01/2002\t01311106204\t01640655222\titskader786@gmail.com\tCox's Bazar, BD\tTerm: Oct 2025 - Present (বর্তমান প্লাটুন ইন-চার্জ)\thttps://cbccbncc.netlify.app/2024/Kader.jpg
24154354\tJannatul Adon\t5\tEX CADET\tCadet\tA+\tFemale\t25/04/2008\t01835559208\t01843266411\tadon@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/adon.jpg
24154355\tAhatesamul Hoque Towky\t5\tEX CADET\tCadet\tB+\tMale\t22/12/2008\t01881064434\t01814720898\ttowky@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/towky.jpg
24154357\tMd Raihan Raihan\t5\tEX CADET\tCadet\tB+\tMale\t27/08/2007\t01835836973\t01835836973\traihan@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/raihan.jpg
24154358\tNur Fatema\t5\tEX CADET\tCadet\tA+\tFemale\t10/05/2007\t01879831698\t01753947530\tfatema@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/Nur Fatema.jpg
24154359\tSifat Hasnat\t5\tEX CADET\tCadet\tAB+\tMale\t14/04/2007\t01886898097\t01825652338\tsifat@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/Sifat Hasnat.jpg
24154360\tMohammad Raffan\t5\tEX CADET (Roster) / Cadet (Profile)\tCadet\tB+\tMale\t12/09/2006\t01316794911\t01316794911\traffan@example.com\tCox's Bazar\t\thttps://cbccbncc.netlify.app/2024/raffan.jpg
24154361\tKamrul Mehedi Shabuj\t5\tEX CADET\tCadet\tO+\tMale\t05/07/2007\t01840117953\t01533027513\tkamrul@example.com\tCox's Bazar\tপ্রাক্তন ক্যাডেট — সম্মানজনক অবসর\thttps://cbccbncc.netlify.app/2024/Shabuj.jpg
24154362\tWazed Hoque Tasin\t5\tEX CADET - Ex Platoon In-Charge\tCadet Lance Corporal\tAB+\tMale\t16.05.2007\t0186381019\t01894336541\tobaidulhoque791001@gmail.com\tCox's Bazar\tTerm: Mar - Oct 2025\thttps://cbccbncc.netlify.app/2024/Tasin.jpg

Cadet No.\tEx-Cadet No.\tName\tBatch / Wing\tGender\tBlood Group\tDate of Birth\tMobile\tGuardian Mobile\tNID / Birth Cert\tEmail\tDivision / District / Upazila / Address / Dept\tNotes / Status / Certificate Info\tPhoto File\tSource Files
25154351\t-\tAbrar Shafi Adib\tArmy Wing\tMale\tO+\t18/09/2009\t01831595122; ####\t1831595122\t2009220000000000; 2.00922E+16\tadibadib86975@gmail.com\tChattogram / Cox's Bazar / বড় মহেশখালী (Moheshkhali) / Cox's Bazar\tNationality: Bangladeshi; Directory listing: আবরার শফি আদিব\thttps://cbccbncc.netlify.app/2025/2025 (7).png\t7u.html, abrar.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html
25154352\t-\tSad Bin Omar\tArmy Wing\tMale\tAB+\t1/7/2009\t####\t1876900571\t2.00922E+16\tofaruque033@gmail.com\tChittagong / Cox's bazer / Chakaria / Konakhali\tsad.html has "Umme Taowfika Alam - Profile" in <title>\thttps://cbccbncc.netlify.app/2025/2025 (6).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, id card.html, sad.html
25154353\t-\tMohammad Aman Ullah\tArmy Wing\tMale\tB+\t15/06/2007; 4/1/2007\t01826040857; ####\t1816618095\t\tmamanullah645@gmail.com; amanullah36141056@gmail.com\tChottogram / Cox's Bazar / Teknaf / Cox's Bazar\tNote: Irregular class attendance (বিশেষ দ্রষ্টব্য: এই ব্যক্তি নিয়মিত ক্লাসে অনুপস্থিত থাকেন।); Directory listing: মোহাম্মদ আমান উল্লাহ\thttps://cbccbncc.netlify.app/2025/2025 (9).png\taman.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html
25154354\tNA\tMohammad Sakib (also "Cadet Sakib Fahim" in pdf.html)\t2025-2026 Batch / Army Wing\tMale\tO+\t1/2/2008\t####\t1884762434\t\tatikurrahmansayed9900@gmail.com\tChattagram / Cox's Bazar / Kutubdia / Cox's Bazar\tCertificate of Endorsement (Mohammad Sakib.pdf, password: BNCC2025 cadet); sakib.html & sakib_2.html have "Umme Taowfika Alam - Profile" in <title>; pdf.html has "Cadet Mohammad Fahim - Endorsement" in <title>; Directory listing: মোহাম্মদ সাকিব\thttps://cbccbncc.netlify.app/2025/2025 (1).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, pdf.html, sakib.html, sakib_2.html
25154355\t-\tMohammad Fahim\tArmy Wing\tMale\tA+\t10/01/2006; 10/1/2006\t01612918015; ####\t1612918015\t2.00622E+16\tIfranulhoque41@gmail.com\tChattogram / Cox's Bazar / Maheshkhali / Cox's Bazar\tDirectory listing: মোহাম্মদ ফাহিম\thttps://cbccbncc.netlify.app/2025/2025 (12).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, fahim.html, gemini-code-1784381645233.html, id card.html
25154356\t-\tTousid Siddik Ayan\tArmy Wing\tMale\tO+\t6/8/2009; 06/08/2009\t01881425011; ####\t1881425011\t2009220000000000; 2.00922E+16\tabubakkarrhu@gmail.com\tChattogram / Cox's Bazar / Ramu, Cox's Bazar (also spelled "Cox's Bazaar")\tNationality: Bangladeshi; Directory listing: তউসিদ সিদ্দিক আয়ান\thttps://cbccbncc.netlify.app/2025/2025 (10).png\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, tousid.html
25154357\t-\tMoinul Hasem Dipto\tArmy Wing\tMale\tB+\t23/11/2009\t01940199008; ####\t1940199008\t2009220000000000; 2.00922E+16\tdipto1040@gmail.com\tChattogram / Cox's Bazar / Moheshkhali, Cox's Bazar\tStatus: স্বেচ্ছায় বিএনসিসি ত্যাগ করেছেন; Nationality: Bangladeshi\thttps://cbccbncc.netlify.app/2025/2025 (8).png\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, id card.html, moinul.html, moinul_2.html
25154358\t-\tSaidul Bashar Samir\t2025-2026 Batch / Army Wing\tMale\tAB+\t06/05/2007; 6/5/2007\t0186xxxxxxx; ####\t8.80186E+12\t9182066960\tbsls43852@gmail.com\tChittagong / Cox's Bazar / Ukhiya, Cox's Bazar\tCertificate of Endorsement (Samir.pdf, password: BNCC2025 cadet); Directory listing: সাইদুল বশর সামির\thttps://cbccbncc.netlify.app/2025/2025 (13).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, saidul.html, saidul_2.html, Samirpdf.html
25154359\t-\tMohammad Ibrahim\t2025-2026 Batch / Army Wing\tMale\tA+\t10/11/2008\t01858570296; ####\t1858570296\t2008220000000000; 2.00822E+16\tmdibrahimcox002@gmail.com\tChattogram / Cox's Bazar / Chakoria, Cox's Bazar\tCertificate of Endorsement (Mohammad Ibrahim.pdf, password: BNCC2026); Nationality: Bangladeshi; Directory listing: মোহাম্মদ ইব্রাহিম\thttps://cbccbncc.netlify.app/2025/2025 (2).png\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, ibrahim.html, id card.html, Mohammad_Ibrahim_Certificate.pdf.html, Mohammad_Ibrahim_Certificate.pdf_2.html
25154360\t22154352\tMohammad Sadek\tArmy Wing\tMale\tA+\t12/03/2006; 10/12/2008\t01825946114; ####\t1924517587\t2.00822E+16\tmdsadekofficial72@gmail.com; mohammadsadekali77@gmail.com\tChottogram / Cox's Bazar / Cox's Bazar sadar / Cox's Bazar\tDirectory listing: মোহাম্মদ সাদেক\thttps://cbccbncc.netlify.app/2025/2025 (3).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, sadek.html, sadek_2.html
25154361\t-\tAlif Rafaj Siddique (Alif Rafaj Alif Siddique)\tArmy Wing\tMale\tO+\t8/4/2008; 08/04/2008\t01839265129; ####\t1839265129\t2010220000000000; 2.01022E+16\tbdtop6007@gmail.com\tBusiness study / Chattogram / Cox's Bazar / Mohashkali, Cox's Bazar\tNationality: Bangladeshi; Directory listing: আলিফ রাফাজ আলিফ সিদ্দিক\thttps://cbccbncc.netlify.app/2025/2025 (11).png\t7u.html, alif.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html
25154362\t22154352\tMr Eftehar Uddin\tArmy Wing\tMale\tB+\t10/09/2007; 10/9/2007\t01860000000; ####\t8.80186E+12\t4680363183\tshawonsikdar2182@gamail.com\tChattogram / Cox's Bazar / Cox's Bazar / Kuroskul, Cox's Bazar\tDirectory listing: মো: ইফতেহার উদ্দিন\thttps://cbccbncc.netlify.app/2025/2025 (4).png\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, eftehar.html, gemini-code-1784381645233.html, id card.html
25154363\t-\tFarhana Bagum (Farhana Bagum Bagum)\tArmy Wing\tFemale\tB+\t05/04/2008; 5/4/2008\t01757953062; ####\t1757953062\t2008220000000000; 2.00822E+16\thossanfarhad@gmail.com\tChattogram / Cox's Bazar / Cox's Bazar\tNationality: Bangladeshi; Directory listing: ফারহানা বেগম বেগম\thttps://cbccbncc.netlify.app/2025/gg (4).jpeg\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, farhana.html, gemini-code-1784381645233.html, id card.html
25154364\t-\tUmme Taowfika Alam\tArmy Wing\tFemale\tA+\t28/11/2008\t01816233554; ####\t1816233554\t2008220000000000; 2.00822E+16\tutaowfikaalam@gmail.com\tChattogram / Cox's Bazar / Cox's Bazar sadar (Cox's Bazar Sadar)\tNationality: Bangladeshi; Directory listing: ক্যাডেট উম্মে তাওফিকা আলম\thttps://cbccbncc.netlify.app/2025/gg (2).jpg\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, umme.html
25154365\t-\tSaleha Sultana Aka\t2025-2026 Batch / Army Wing\tFemale\tB+\t15/06/2006; 20/07/2005\t01880644082; ####\t1880644082\t9592806377\tsalehasultanaaka@gmail.com; Salehasultanaaka07@gmail.com\tChittagong / Cox's bazar / Sadar / Cox's bazar\tCertificate of Endorsement (Saleha Sultana Aka.pdf, password: BNCC2026); Directory listing: ছালেহা সুলতানা একা\thttps://cbccbncc.netlify.app/2025/gg (2).jpeg\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, saleha.html, Saleha_Sultana_Aka_pdf.html
25154366\t-\tFatema Akter (Fatema Akter Falak)\tArmy Wing\tFemale\tO+\t03/07/2006; 3/7/2006\t01882920070; ####\t1882920070\t2.00622E+16\ttanjinabintetanno@gmail.com\tChottogram / Cox's Bazar / Cox's Bazar\tDirectory listing: ফাতেমা আক্তার ফালাক\thttps://cbccbncc.netlify.app/2025/gg (1).jpeg\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, fatema_2.html, gemini-code-1784381645233.html, id card.html
25154367\t-\tTanisha Rahaman (Tanisha Rahaman Rahaman)\tArmy Wing\tFemale\tO+\t07/03/2010; 7/3/2010\t01816604511; ####\t1816604511\t2010220000000000; 2.01022E+16\ttanisharahman9698@gmail.com\tChattogram / Cox's Bazar / Cox's Bazar\tNationality: Bangladeshi; Directory listing: তানিশা রহমান রহমান\thttps://cbccbncc.netlify.app/2025/gg (3).jpg\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, tanisha.html
25154368\t-\tAnwesha Barua Arohi\t2025-2026 Batch / Army Wing\tFemale\tO+\t04/09/2008; 4/9/2008\t01882208109; ####\t1882208109\t2008220000000000; 2.00822E+16\tAnweshabarua903gmail.com\tChattogram / CoxBazar / Ukhiya, CoxBazar\tCertificate of Endorsement (Anwesha.pdf); Nationality: Bangladeshi; Directory listing: অন্বেষা বড়য়া আরোহী\thttps://cbccbncc.netlify.app/2025/gg (3).jpeg\t7u.html, Anwesha Barua Arohipdf.html, anwesha.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html
25154369\t-\tNusrat Samim Nuri\tArmy Wing\tFemale\tO+\t17/12/2007; 6/2/2008\t01825946114; ####\t1838694251\t২.০০৮২২E+১৬\tnusratsamimnuri@gmail.com; nusratnuri786@gmail.com\tctg / Cox's Bazar / Rumo, Cox's Bazar\tDirectory listing: নুসরাত ছমিম নূরী\thttps://cbccbncc.netlify.app/2025/gg (5).jpeg\tbncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, nusrat.html
25154370\t22154351\tIrfatul Jannat Kakoli\tArmy Wing\tFemale\tB+\t24/01/2005\t01816233554; ####\t8.80195E+12\t2005220000000000; 2.00522E+16\tirfatuljannat51@gmail.com\tChattogram / Cox's Bazar / Cox's Bazar\tEx Cadet Number: 22154351; Nationality: Bangladeshi; Directory listing: ইরফাতুল জান্নাত কাকলি\thttps://cbccbncc.netlify.app/2025/gg (1).jpg\t7u.html, bncc pad.html, cadets_3.html, deepseek_html_20251202_8625d1.html, gemini-code-1784381645233.html, id card.html, kakoli.html, kakoli_2.html`;

const IMPORT_BATCH_ID = "IMP-LEGACY-2026";
const IMPORT_TIMESTAMP = "2026-11-30T14:46:00.000Z";

function extractNotesParts(notes: string) {
  const clean = cleanRawCell(notes);
  if (!clean) {
    return {
      banglaName: "",
      certificateInfo: "",
      nationality: "",
      serviceRecordNote: "",
    };
  }
  const parts = clean.split(";").map((p) => p.trim()).filter(Boolean);
  let banglaName = "";
  const certs: string[] = [];
  let nationality = "";
  const others: string[] = [];

  for (const part of parts) {
    if (/^Directory listing:/i.test(part)) {
      banglaName = part.replace(/^Directory listing:\s*/i, "").trim();
    } else if (/^Certificate of Endorsement/i.test(part)) {
      certs.push(part);
    } else if (/^Nationality:/i.test(part)) {
      nationality = part.replace(/^Nationality:\s*/i, "").trim();
    } else {
      others.push(part);
    }
  }

  return {
    banglaName,
    certificateInfo: certs.join("; "),
    nationality,
    serviceRecordNote: others.join("; "),
  };
}

function parse2025Name(rawName: string): { fullName: string; alternativeName: string } {
  const clean = cleanRawCell(rawName);
  const sakibMatch = clean.match(/^(.+?)\s*\(also\s*"([^"]+)"[^)]*\)$/i);
  if (sakibMatch) {
    return {
      fullName: sakibMatch[1].trim(),
      alternativeName: sakibMatch[2].trim(),
    };
  }
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    return {
      fullName: parenMatch[1].trim(),
      alternativeName: parenMatch[2].trim(),
    };
  }
  return { fullName: clean, alternativeName: "" };
}

function parse2025Location(rawLoc: string): {
  division: string;
  district: string;
  upazila: string;
  fullAddress: string;
  departmentOrGroup: string;
} {
  const clean = cleanRawCell(rawLoc);
  if (!clean) {
    return { division: "", district: "", upazila: "", fullAddress: "", departmentOrGroup: "" };
  }
  const parts = clean.split("/").map((p) => p.trim()).filter(Boolean);
  let departmentOrGroup = "";
  let geoParts = parts;

  if (parts.length > 0 && /^business\s*study|^science|^humanities|^arts|^commerce/i.test(parts[0])) {
    departmentOrGroup = parts[0];
    geoParts = parts.slice(1);
  }

  const division = geoParts[0] || "";
  const district = geoParts[1] || "";
  const upazila = geoParts.slice(2).join(", ");
  return {
    division,
    district,
    upazila,
    fullAddress: clean,
    departmentOrGroup,
  };
}

export function buildHistoricalCentralCadetsSeed(): CentralCadetRecord[] {
  const lines = HISTORICAL_RAW_TSV.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const records: CentralCadetRecord[] = [];

  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i].split("\t");
    const firstCol = cleanRawCell(cols[0]);

    // Skip section header lines
    if (firstCol === "Cadet No.") continue;

    // Section 1: 2023 Batch (Batch 4) — Cadet No starts with 23
    if (firstCol.startsWith("23")) {
      const cadetNumber = firstCol;
      const rawName = cleanRawCell(cols[1]);
      const rankStatus = cleanRawCell(cols[2]);
      const batchRole = cleanRawCell(cols[3]);
      const fatherName = cleanRawCell(cols[4]);
      const motherName = cleanRawCell(cols[5]);
      const institution = cleanRawCell(cols[6]);
      const additionalNotes = cleanRawCell(cols[7]);
      const photoUrl = cleanRawCell(cols[8]);

      const { fullName, alternativeName } = parse2025Name(rawName);
      const isInCharge = /Platoon In-Charge/i.test(batchRole);
      const batchLabel = /Batch 4/i.test(batchRole) ? "2023 Batch (Batch 4)" : "2023 Batch";

      const rawImportedFields: Record<string, string> = {
        "Cadet No.": cadetNumber,
        Name: rawName,
        "Rank / Status": rankStatus,
        "Batch / Role": batchRole,
        "Father's Name": fatherName,
        "Mother's Name": motherName,
        Institution: institution,
        "Additional Notes / Service": additionalNotes,
        "Photo File": photoUrl,
      };

      const rec: CentralCadetRecord = {
        internalRecordId: `CDR-2023-${cadetNumber}`,
        cadetNumber,
        exCadetNumber: "",
        claimStatus: "UNCLAIMED",
        claimedByUserId: null,
        claimedByPermanentUserId: null,
        linkedCadetProfileId: null,
        claimedAt: null,
        claimApprovedBy: null,
        claimApprovedByName: null,

        fullName,
        alternativeName,
        banglaName: "",
        fatherName,
        motherName,
        gender: "",
        dateOfBirth: "",
        allDatesOfBirth: [],
        bloodGroup: "",
        mobileNumber: "",
        allMobileNumbers: [],
        guardianContact: "",
        nidOrBirthCert: "",
        emailAddress: "",
        allEmails: [],

        batch: batchLabel,
        wing: "",
        rank: "",
        currentOrFormerStatus: rankStatus,
        isFormerCadet: true,
        platoonResponsibility: isInCharge ? "Ex Platoon In-Charge (Batch 4)" : "",
        servicePeriod: "",
        previousDesignation: isInCharge ? "Ex Platoon In-Charge" : "",
        certificateInfo: "",
        additionalServiceRecords: additionalNotes,

        institution,
        division: "",
        district: "",
        upazila: "",
        fullAddress: "",
        departmentOrGroup: "",

        profilePhotoUrl: photoUrl,
        existingProfileUrl: "",
        sourceFiles: [],
        otherDocuments: [],

        additionalNotes,
        nationality: "",
        dataSource: "legacy_import_2026",
        importBatchId: IMPORT_BATCH_ID,
        importedAt: IMPORT_TIMESTAMP,
        importedBy: "System Historical Dataset Import",
        rawImportedFields,
        missingFields: [],
        duplicateFlags: [],
        createdAt: IMPORT_TIMESTAMP,
        updatedAt: IMPORT_TIMESTAMP,
      };
      rec.missingFields = computeMissingFields(rec);
      records.push(rec);
      continue;
    }

    // Section 2: 2024 Batch (Batch 5) — Cadet No starts with 24
    if (firstCol.startsWith("24")) {
      const cadetNumber = firstCol;
      const fullName = cleanRawCell(cols[1]);
      const batchNum = cleanRawCell(cols[2]);
      const statusRaw = cleanRawCell(cols[3]);
      const rank = cleanRawCell(cols[4]);
      const bloodGroup = cleanRawCell(cols[5]);
      const gender = cleanRawCell(cols[6]);
      const dob = cleanRawCell(cols[7]);
      const mobile = cleanRawCell(cols[8]);
      const guardianMobile = cleanRawCell(cols[9]);
      const email = cleanRawCell(cols[10]);
      const locationRaw = cleanRawCell(cols[11]);
      const notes = cleanRawCell(cols[12]);
      const photoUrl = cleanRawCell(cols[13]);

      const isActive = /^ACTIVE/i.test(statusRaw);
      const isCurrentInCharge = /Current Platoon In-Charge/i.test(statusRaw);
      const isExInCharge = /Ex Platoon In-Charge/i.test(statusRaw);
      const servicePeriodMatch = notes.match(/Term:\s*([^(]+)/i);

      const rawImportedFields: Record<string, string> = {
        "Cadet No.": cadetNumber,
        Name: fullName,
        "Batch Number": batchNum,
        Status: statusRaw,
        Rank: rank,
        "Blood Group": bloodGroup,
        Gender: gender,
        "Date of Birth": dob,
        Mobile: mobile,
        "Guardian Mobile": guardianMobile,
        Email: email,
        "Location / District": locationRaw,
        "Additional Notes": notes,
        "Photo File": photoUrl,
      };

      const rec: CentralCadetRecord = {
        internalRecordId: `CDR-2024-${cadetNumber}`,
        cadetNumber,
        exCadetNumber: "",
        claimStatus: "UNCLAIMED",
        claimedByUserId: null,
        claimedByPermanentUserId: null,
        linkedCadetProfileId: null,
        claimedAt: null,
        claimApprovedBy: null,
        claimApprovedByName: null,

        fullName,
        alternativeName: "",
        banglaName: "",
        fatherName: "",
        motherName: "",
        gender,
        dateOfBirth: dob,
        allDatesOfBirth: dob ? [dob] : [],
        bloodGroup,
        mobileNumber: mobile,
        allMobileNumbers: mobile ? [mobile] : [],
        guardianContact: guardianMobile,
        nidOrBirthCert: "",
        emailAddress: email,
        allEmails: email ? [email] : [],

        batch: batchNum === "5" ? "2024 Batch (Batch 5)" : batchNum,
        wing: "",
        rank,
        currentOrFormerStatus: statusRaw,
        isFormerCadet: !isActive,
        platoonResponsibility: isCurrentInCharge
          ? "Current Platoon In-Charge"
          : isExInCharge
          ? "Ex Platoon In-Charge"
          : "",
        servicePeriod: servicePeriodMatch ? servicePeriodMatch[1].trim() : "",
        previousDesignation: isExInCharge ? "Ex Platoon In-Charge" : "",
        certificateInfo: "",
        additionalServiceRecords: notes,

        institution: "",
        division: "",
        district: locationRaw,
        upazila: "",
        fullAddress: locationRaw,
        departmentOrGroup: "",

        profilePhotoUrl: photoUrl,
        existingProfileUrl: "",
        sourceFiles: [],
        otherDocuments: [],

        additionalNotes: notes,
        nationality: "",
        dataSource: "legacy_import_2026",
        importBatchId: IMPORT_BATCH_ID,
        importedAt: IMPORT_TIMESTAMP,
        importedBy: "System Historical Dataset Import",
        rawImportedFields,
        missingFields: [],
        duplicateFlags: [],
        createdAt: IMPORT_TIMESTAMP,
        updatedAt: IMPORT_TIMESTAMP,
      };
      rec.missingFields = computeMissingFields(rec);
      records.push(rec);
      continue;
    }

    // Section 3: 2025 Batch — Cadet No starts with 25
    if (firstCol.startsWith("25")) {
      const cadetNumber = firstCol;
      const rawExCadet = cleanRawCell(cols[1]);
      const exCadetNumber =
        rawExCadet === "-" || rawExCadet.toUpperCase() === "NA" ? "" : rawExCadet;
      const rawName = cleanRawCell(cols[2]);
      const batchWingRaw = cleanRawCell(cols[3]);
      const gender = cleanRawCell(cols[4]);
      const bloodGroup = cleanRawCell(cols[5]);
      const dobRaw = cleanRawCell(cols[6]);
      const mobileRaw = cleanRawCell(cols[7]);
      const guardianMobile = cleanRawCell(cols[8]);
      const nidBirthCert = cleanRawCell(cols[9]);
      const emailRaw = cleanRawCell(cols[10]);
      const locationRaw = cleanRawCell(cols[11]);
      const notesRaw = cleanRawCell(cols[12]);
      const photoUrl = cleanRawCell(cols[13]);
      const sourceFilesRaw = cleanRawCell(cols[14]);

      const { fullName, alternativeName } = parse2025Name(rawName);
      const loc = parse2025Location(locationRaw);
      const noteInfo = extractNotesParts(notesRaw);

      const allDatesOfBirth = dobRaw
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean);
      const allMobileTokens = mobileRaw
        .split(";")
        .map((m) => m.trim())
        .filter(Boolean);
      const usableMobiles = allMobileTokens.filter(
        (m) => m !== "####" && !/x{3,}/i.test(m)
      );
      const allEmails = emailRaw
        .split(";")
        .map((e) => e.trim())
        .filter(Boolean);
      const sourceFiles = sourceFilesRaw
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean);

      const wingMatch = batchWingRaw.match(/(Army Wing|Navy Wing|Air Wing)/i);
      const wing = wingMatch ? wingMatch[1] : batchWingRaw;
      const batch = /2025-2026/i.test(batchWingRaw) ? "2025-2026 Batch" : "2025 Batch";

      const leftBNCC = /স্বেচ্ছায় বিএনসিসি ত্যাগ|ত্যাগ করেছেন/i.test(notesRaw);
      const currentOrFormerStatus = leftBNCC
        ? "EX CADET (স্বেচ্ছায় বিএনসিসি ত্যাগ করেছেন)"
        : "ACTIVE (2025 Batch)";

      // Derive dedicated profile html file reference if one exists beyond shared directory pages
      const personalHtmlFile = sourceFiles.find(
        (f) =>
          f.endsWith(".html") &&
          !["7u.html", "bncc pad.html", "cadets_3.html", "id card.html"].includes(f.toLowerCase()) &&
          !f.startsWith("deepseek_") &&
          !f.startsWith("gemini-")
      );

      const rawImportedFields: Record<string, string> = {
        "Cadet No.": cadetNumber,
        "Ex-Cadet No.": rawExCadet,
        Name: rawName,
        "Batch / Wing": batchWingRaw,
        Gender: gender,
        "Blood Group": bloodGroup,
        "Date of Birth": dobRaw,
        Mobile: mobileRaw,
        "Guardian Mobile": guardianMobile,
        "NID / Birth Cert": nidBirthCert,
        Email: emailRaw,
        "Division / District / Upazila / Address / Dept": locationRaw,
        "Notes / Status / Certificate Info": notesRaw,
        "Photo File": photoUrl,
        "Source Files": sourceFilesRaw,
      };

      const rec: CentralCadetRecord = {
        internalRecordId: `CDR-2025-${cadetNumber}`,
        cadetNumber,
        exCadetNumber,
        claimStatus: "UNCLAIMED",
        claimedByUserId: null,
        claimedByPermanentUserId: null,
        linkedCadetProfileId: null,
        claimedAt: null,
        claimApprovedBy: null,
        claimApprovedByName: null,

        fullName,
        alternativeName,
        banglaName: noteInfo.banglaName,
        fatherName: "",
        motherName: "",
        gender,
        dateOfBirth: allDatesOfBirth[0] || "",
        allDatesOfBirth,
        bloodGroup,
        mobileNumber: usableMobiles[0] || "",
        allMobileNumbers: allMobileTokens,
        guardianContact: guardianMobile,
        nidOrBirthCert: nidBirthCert,
        emailAddress: allEmails[0] || "",
        allEmails,

        batch,
        wing,
        rank: "",
        currentOrFormerStatus,
        isFormerCadet: leftBNCC,
        platoonResponsibility: "",
        servicePeriod: "",
        previousDesignation: "",
        certificateInfo: noteInfo.certificateInfo,
        additionalServiceRecords: noteInfo.serviceRecordNote,

        institution: "",
        division: loc.division,
        district: loc.district,
        upazila: loc.upazila,
        fullAddress: loc.fullAddress,
        departmentOrGroup: loc.departmentOrGroup,

        profilePhotoUrl: photoUrl,
        existingProfileUrl: personalHtmlFile || "",
        sourceFiles,
        otherDocuments: [],

        additionalNotes: notesRaw,
        nationality: noteInfo.nationality,
        dataSource: "legacy_import_2026",
        importBatchId: IMPORT_BATCH_ID,
        importedAt: IMPORT_TIMESTAMP,
        importedBy: "System Historical Dataset Import",
        rawImportedFields,
        missingFields: [],
        duplicateFlags: [],
        createdAt: IMPORT_TIMESTAMP,
        updatedAt: IMPORT_TIMESTAMP,
      };
      rec.missingFields = computeMissingFields(rec);
      records.push(rec);
    }
  }

  records.push(...build2026BatchCentralCadets());

  return detectDuplicateFlags(records);
}
