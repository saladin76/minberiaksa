import { ZENKI_ANNEX, ZENKI_UNITS, type ZenkiAnnexPart, type ZenkiQuote, type ZenkiUnit } from "./zenki";

/**
 * The Nur ad-Din Zangi syllabus in Turkish (owner, 2026-11-30, after the
 * Turkish review asked for the page in Turkish).
 *
 * Everything the reader studies is translated: the quotes, the concepts, each
 * session's title, duration, topics and objectives, the annex, and the two
 * texts on Nur ad-Din and on the minbar. The reading lists are not: they are
 * Arabic books, and a book is cited by its own title, author and publisher.
 * They are taken from the Arabic syllabus so the two never drift apart.
 */

const QUOTES: readonly ZenkiQuote[] = [
  { text: "(Yiğit ve cesurdu; himmeti yüksek, niyeti salih, saygınlığı büyük ve dindarlığı apaçıktı.)", by: "İmam İbn Kesîr" },
  { text: "(Nûreddin çok okurdu; namazını cemaatle kılar, oruç tutar, Kur’an okur ve tesbih ederdi. Hayırlı âlimlere benzemeye çalışırdı. Onu gören herkes, saltanatın heybeti ve hükümdarlığın vakarı karşısında hayranlık duyardı.)", by: "İmam Zehebî" },
  { text: "(Siyer kitaplarını okudum; Hulefâ-i Râşidîn ve Ömer b. Abdülaziz’den sonra onunkinden daha güzel ve adalete onun kadar özen gösteren bir hayat görmedim.)", by: "Tarihçi İbnü’l-Esîr" },
];

const VOCAB: readonly string[] = [
  "Değer ve fazilet",
  "Tarih ve mekân",
  "Mukaddesatın ve Kudüs halkının çektiği acılar",
  "İşgal ve Siyonizm",
  "Mücadelenin geleceği ve zalim projenin sonu",
  "Her türüyle direniş ve karşı duruş",
  "Ümmetin ve bireylerin görevleri",
  "Dinî Siyonist hareket",
  "Âlimlerin ıslah ve kurtuluş projesi",
];

type UnitText = Omit<ZenkiUnit, "refs">;

const UNITS: readonly UnitText[] = [
  {
    n: "Açılış",
    title: "Tanışma; kursun ve programının tanıtımı",
    duration: "1 saat",
    topics: [
      "Katılımcıların birbiriyle tanışması.",
      "Nûreddin Mahmud Zengî’nin, çalışmalarının ve Beytülmakdis’in fethine yönelik projesinin tanıtımı.",
      "Kursun ve programının tanıtımı.",
    ],
    goals: ["Katılımcıyı kursa hazırlamak ve kursun akışı ile programı hakkında net bir tasavvur oluşturmak."],
  },
  {
    n: "1",
    title: "Birinci Ünite: Kur’an-ı Kerim’de Beytülmakdis’i yüceltme metodu",
    duration: "90 dakika",
    topics: [
      "Birinci bölüm: Beytülmakdis’in faziletleri.",
      "İkinci bölüm: Beytülmakdis’in peygamberleri ve Kur’an kıssalarının coğrafyası.",
    ],
    goals: [
      "Mescid-i Aksâ’nın değerine dair Kur’anî bakışı kavramak ve onun ebedî faziletini öğrenmek.",
      "Peygamberlerin Mescid-i Aksâ’daki izlerini takip etmek; oradan kimlerin geçtiğini ve orada hangi duraklarının bulunduğunu öğrenmek.",
    ],
  },
  {
    n: "2",
    title: "İkinci Ünite: Sünnet-i Nebeviyye’de Beytülmakdis’i yüceltme metodu",
    duration: "90 dakika",
    topics: [
      "Birinci bölüm: Sünnette Beytülmakdis’in faziletleri ve bu konudaki nebevî lafızların tahlili (seçilmiş hadisler üzerine tahlilî bir çalışma).",
      "İkinci bölüm: Nebevî planda Beytülmakdis.",
      "Üçüncü bölüm: Sahabenin Beytülmakdis ile ilişkisi.",
    ],
    goals: [
      "Sünnet-i Nebeviyye üzerinden Mescid-i Aksâ’nın mekân ve zaman faziletini ve orada ribât tutanların değerini idrak etmek.",
      "Beytülmakdis’in Peygamber Efendimiz’in (s.a.v.) kalbindeki yerini öğrenmek.",
      "Sahabenin fethe zemin hazırlayan adımlarını öğrenmek, sorularından onların Aksâ’ya bağlılığını görmek ve Mescid-i Aksâ’nın nebevî dönemde hem sohbetlerde hem planlarda nasıl yer aldığını kavramak.",
    ],
  },
  {
    n: "3",
    title: "Üçüncü Ünite: Kudüs’ün coğrafyası: toprak, nüfus ve Mescid-i Aksâ’nın yapıları",
    duration: "90 dakika",
    topics: [
      "Birinci bölüm: Toprak ve nüfus: Filistin’in coğrafyası, Kudüs’ün konumu, nüfusun dağılımı.",
      "İkinci bölüm: Mescid-i Aksâ’nın tanımı ve yapıları.",
    ],
    goals: [
      "Filistin’i ve Kudüs şehrini coğrafî ve demografik olarak tanımak, ikisi hakkında genel bir bilgi edinmek.",
      "Mescid-i Aksâ’yı, yapılarını ve eserlerini tanımak; mescidin kavramını ve tüm alanını kavramak.",
    ],
  },
  {
    n: "4",
    title: "Dördüncü Ünite: Beytülmakdis tarihinden duraklar",
    duration: "6 saat",
    topics: [
      "Birinci bölüm: Kudüs’ün ilk kuruluşu (kursun amaçlarına hizmet ettiği ölçüde).",
      "İkinci bölüm: Hz. Ömer dönemindeki İslâm fethi.",
      "Üçüncü bölüm: Selahaddin dönemindeki İslâm fethi.",
      "Dördüncü bölüm: Kudüs’ün modern işgali.",
    ],
    goals: [
      "Beytülmakdis şehrinin İslâm öncesi medeniyetlerdeki ve ilk göçlerdeki tarihini öğrenmek.",
      "Kudüs’ün İslâm fethinin hikâyesini ve Selahaddin’in Hıttîn Savaşı’yla şehri Haçlılardan kurtarışını öğrenmek.",
      "Kudüs’ün işgalinin tarihini ve Siyonist devletin kuruluşunu öğrenmek.",
    ],
  },
  {
    n: "5",
    title: "Beşinci Ünite: Siyonist işgalin tanıtımı: nitelikler, inançlar ve kurumlar",
    duration: "4 saat",
    topics: [
      "Birinci bölüm: Şer‘î naslar ışığında Yahudilerin nitelikleri.",
      "İkinci bölüm: Yahudilerin Kudüs’le ilgili inançları.",
      "Üçüncü bölüm: Siyonist hareketin doğuşu ve önde gelen isimleri.",
      "Dördüncü bölüm: Siyonist yapı: kurumları ve partileri.",
    ],
    goals: [
      "Yahudi dinî zihniyetini anlamak ve inançları hakkında bilgi edinmek.",
      "Siyonist siyasî projeyi, hedeflerini, öncülerini ve doğuş tarihini tanımak.",
    ],
  },
  {
    n: "6",
    title: "Altıncı Ünite: İşgal altındaki Beytülmakdis: projeler ve Yahudileştirme",
    duration: "2 saat",
    topics: ["Birinci bölüm: İnsan ve kimlik.", "İkinci bölüm: Toprak, mukaddesat ve Yahudileştirme planları."],
    goals: [
      "Kudüs şehrinin maruz kaldığı Yahudileştirme projesini ve halkının gündelik acılarını kavramak.",
      "Mescid-i Aksâ’yı ortadan kaldırmaya yönelik Siyonist projeleri anlamak ve ona karşı yapılan ihlallerin türlerini ve biçimlerini öğrenmek.",
    ],
  },
  {
    n: "7",
    title: "Yedinci Ünite: Beytülmakdis’te mücadelenin geleceği ve işgalin sona ereceğinin işaretleri",
    duration: "2 saat",
    topics: ["Birinci bölüm: Mücadelenin geleceğine dair şer‘î müjde.", "İkinci bölüm: İşgalin sona ereceğinin işaretleri."],
    goals: [
      "Katılımcının, işgal gerçeği ile iman açısından vaat edilen gelecek arasında bağ kurması; zaferin sünnetlerini ve mücadelenin kurallarını anlaması.",
      "Devletlerin doğuşu ve çöküşündeki değişim sünnetlerini kavrayıp bugünkü İsrail’e uygulayarak işgalin sona ereceğine dair somut müjdeleri tanımak.",
    ],
  },
  {
    n: "8",
    title: "Sekizinci Ünite: İşgale karşı direniş: araçları, hükümleri ve biçimleri",
    duration: "3 saat",
    topics: [
      "Birinci bölüm: İlmî direniş.",
      "İkinci bölüm: Malî direniş.",
      "Üçüncü bölüm: Medya yoluyla direniş.",
      "Dördüncü bölüm: Normalleşmeye karşı direniş.",
      "Beşinci bölüm: İşgale karşı direnişte güncel meseleler: Beytülmakdis’te ribâtın hükümleri (ribâtı desteklemede ümmetin rolünü hatırlamak), kadınların işgale karşı direnişinin hükümleri, gayrimenkullerin işgalciye satışının haramlığı, Kudüs’ün satılmasına varan anlaşmalar hakkında âlimlerin fetvaları.",
    ],
    goals: [
      "Siyonist projeye karşı kapsamlı ve çeşitli direniş biçimlerini öğrenmek.",
      "Beytülmakdis ile ilgili şer‘î meseleleri tanımak ve tartışmak.",
    ],
  },
  {
    n: "9",
    title: "Dokuzuncu Ünite: Beytülmakdis ve Kudüs meselelerine karşı görevimiz üzerine etkileşimli atölye",
    duration: "Katılım ve verime göre açık",
    topics: ["Katılımcıların bilgisini bireysel ve kurumsal düzeyde ortak, uygulanabilir görevlere dönüştürmek."],
    goals: ["Beytülmakdis ve Kudüs meselelerine karşı bireysel ve kurumsal olarak uygulanabilir somut görevler belirlemek."],
  },
];

type AnnexText = Omit<ZenkiAnnexPart, "refs">;

const ANNEX: readonly AnnexText[] = [
  {
    title: "Birinci İlmî Oturum: Yahudi dinî kurumu ve Siyonist projeyi güçlendirmedeki rolü",
    topics: [
      "Birinci bölüm: Dinî akımlar ve Siyonist kurumlar.",
      "İkinci bölüm: Yahudi efsanesinin Tevrat anlatısı ve Mabet planının propagandası ile Mescid-i Aksâ’nın yıkılması felsefesi.",
    ],
    elements: [
      "Aksâ’yı Yahudileştirmek için çalışan grupların faaliyetlerinin boyutu.",
      "Yahudilerin Beytülmakdis’e yönelik dinî inancı ve iddia edilen tasavvuru yerleştirmek için siyasetin hahamı kullanması.",
    ],
  },
  {
    title: "İkinci İlmî Oturum: Mescid-i Aksâ’nın kurtuluş planında ve savunulmasında âlimlerin rolleri",
    topics: [
      "Birinci bölüm: Bilginin gücü ve Aksâ’yı güçlendirmedeki rolü.",
      "İkinci bölüm: Direniş ve kurtuluş projesinde âlimlerden tarihî örnekler.",
      "Üçüncü bölüm: Beytülmakdis için infak ve vakıf, bildiri yayımlama, kamuoyuna öncülük etme ve hükümetlere baskı yapma konusunda yerel ve ümmet genelinden örnekler.",
    ],
    elements: [
      "Selahaddin’in kurtuluş hareketinde Kadı İbn Şeddâd ve Kadı Fâzıl örneği.",
      "İngilizlerin planlarına karşı Müftü Şeyh Emin el-Hüseynî örneği.",
      "Siyonist çetelere karşı Suriyeli Şeyh İzzeddin el-Kassâm örneği.",
      "Aksâ’ya yönelik saldırı planlarına karşı günümüz âlimler hareketi örneği.",
    ],
  },
];

const WHO_TEXT =
  "Nûreddin Mahmud, Sultan İmâdüddin’in oğlu ve Zengî Devleti’nin kurucusudur. 511/1118’de Türkmen asıllı bir aileden Halep’te doğdu, 569/1174’te vefat etti ve “Şehid” lakabıyla anıldı; hükümdarlığı 28 yıl sürdü. Bu dönemde İslâm emirliklerini birleştirdi, Haçlı seferlerine karşı durdu ve Mescid-i Aksâ’nın kurtuluşunu planladı. İlme ve medreselere önem verdi, adaleti yaydı ve halka hizmet etti. Projesi ve gayretleriyle Kudüs’ün fethine giden yol Selahaddin Eyyûbî için açıldı; Kudüs’ün fethi Zengîler’in cihadının bir meyvesiydi.";

/* The Arabic source dates the minbar 564/1186. 564 AH fell in 1168–69 CE, so the
   Turkish reads 1168; the Arabic text is left for the owner to correct. */
const WHY_MINBAR_TEXT =
  "564/1168 yılında komutan Nûreddin Zengî, Halep ve Şam’da görkemli ahşap bir minber yaptırdı. Ümmeti güçlendirmek, Haçlılara karşı durmak ve Mescid-i Aksâ’yı kurtarmak için planını başlattı ve minberini Şam’dan, kurtarılmış Beytülmakdis’e taşımayı adadı. Yolunu, ümmetin hayalini gerçekleştiren talebesi Nâsır Selahaddin Eyyûbî tamamladı: Zengî’nin minberini Mescid-i Aksâ’ya taşıdı ve minberin sesi Aksâ’dan 90 yıl uzak kaldıktan sonra onun üzerinde hutbe okudu. Selahaddin o gün şöyle dedi: (Ülkeleri kılıçlarla fethettiğimi sanmayın; ben onları Kadı Fâzıl’ın kalemiyle fethettim.) Bu söz, kurtuluş ve güçlenme projesinde âlimlerin, kadıların ve fakihlerin rolüne bir işaretti. İşte bu sahne için (Uluslararası Minber-i Aksâ Derneği) adı bir sembol oldu.";

export const ZENKI_TR = {
  quotes: QUOTES,
  vocab: VOCAB,
  units: UNITS.map((unit, i) => ({ ...unit, refs: ZENKI_UNITS[i]?.refs ?? [] })) as readonly ZenkiUnit[],
  annex: ANNEX.map((part, i) => ({ ...part, refs: ZENKI_ANNEX[i]?.refs ?? [] })) as readonly ZenkiAnnexPart[],
  who: WHO_TEXT,
  whyMinbar: WHY_MINBAR_TEXT,
};
