// Works out what a post is about, on this computer, in English, Bangla and
// Banglish. Each topic has sure words (one is enough) and hints (it takes two).
// words.js handles endings and spelling, so one script is often enough.
SCROLLUMA.topicEngine = (() => {
  const { createIndex, split } = SCROLLUMA.words;

  const LEXICON = {
    cricket: {
      sure: "cricket, ক্রিকেট, cricketer, ক্রিকেটার, t20, ipl, আইপিএল, bpl, বিপিএল, psl, odi, wicket, উইকেট, batsman, ব্যাটসম্যান, batter, bowler, বোলার, bowling, বোলিং, icc, bcb, বিসিবি, hattrick wicket, test match, টেস্ট ম্যাচ, টি টোয়েন্টি, shakib al hasan, সাকিব আল হাসান, tamim iqbal, তামিম ইকবাল, mushfiqur, মুশফিকুর, mustafizur, মুস্তাফিজুর, virat kohli, kohli, কোহলি, babar azam, বাবর আজম, rohit sharma, tigers squad, lords test, asia cup, এশিয়া কাপ, run chase, run out, রান আউট, lbw, maiden over, powerplay, পাওয়ারপ্লে, test cricket, stumps, all rounder, অলরাউন্ডার",
      hint: "innings, ইনিংস, run, রান, over, ওভার, century, সেঞ্চুরি, sixer, ছক্কা, stadium, স্টেডিয়াম, match, ম্যাচ, final, ফাইনাল, world cup, বিশ্বকাপ, squad, স্কোয়াড, captain, অধিনায়ক, batting, ব্যাটিং, spinner, toss, টস, sixes, chase, bat, ball, বল, fielding, ফিল্ডিং, pitch, পিচ, bowled, boundary, চার ছক্কা, mirpur, মিরপুর",
    },
    football: {
      sure: "football, ফুটবল, footballer, ফুটবলার, soccer, fifa, ফিফা, uefa, messi, মেসি, ronaldo, রোনালদো, neymar, নেইমার, mbappe, এমবাপ্পে, real madrid, রিয়াল মাদ্রিদ, barcelona, বার্সেলোনা, manchester united, manchester city, liverpool fc, champions league, চ্যাম্পিয়ন্স লিগ, premier league, প্রিমিয়ার লিগ, la liga, লা লিগা, goalkeeper, গোলকিপার, copa america, কোপা আমেরিকা, ballon dor, penalty shootout, hala madrid, vinicius, ভিনিসিয়ুস, haaland, হালান্ড, yamal, ইয়ামাল, arsenal, আর্সেনাল, chelsea, bayern, juventus, psg, inter miami, europa league, abahani, আবাহনী, mohammedan, মোহামেডান, offside, অফসাইড, free kick, ফ্রি কিক, red card, লাল কার্ড, midfield, মিডফিল্ড, saff",
      hint: "goal, গোল, penalty, পেনাল্টি, argentina, আর্জেন্টিনা, brazil, ব্রাজিল, stadium, স্টেডিয়াম, match, ম্যাচ, final, ফাইনাল, world cup, বিশ্বকাপ, striker, স্ট্রাইকার, midfielder, defender, coach, কোচ, jersey, জার্সি, assist, madrid, মাদ্রিদ, barca, বার্সা, liverpool, second half, first half, referee, রেফারি, half time, transfer, league, লিগ, defence",
    },
    politics: {
      sure: "politics, রাজনীতি, rajniti, political, রাজনৈতিক, politician, election, নির্বাচন, nirbachon, parliament, সংসদ, জাতীয় সংসদ, prime minister, প্রধানমন্ত্রী, minister, মন্ত্রী, montri, bnp, বিএনপি, awami league, আওয়ামী লীগ, chhatra league, ছাত্রলীগ, ছাত্রদল, jamaat, জামায়াত, এনসিপি, sheikh hasina, শেখ হাসিনা, khaleda zia, খালেদা জিয়া, tarique rahman, তারেক রহমান, democracy, গণতন্ত্র, hartal, হরতাল, রাষ্ট্রপতি, donald trump, trump, ট্রাম্প, biden, narendra modi, নরেন্দ্র মোদি, putin, পুতিন, senate, election commission, নির্বাচন কমিশন, interim government, অন্তর্বর্তী সরকার, coup, আন্দোলনকারী, স্পিকার, সাংসদ, সংসদ সদস্য, member of parliament, মেয়র, কাউন্সিলর, ভোটার, voter, manifesto, ইশতেহার, diplomat, কূটনীতিক, জাতিসংঘ, united nations, white house, হোয়াইট হাউস, মনোনয়ন, foreign policy, পররাষ্ট্র, গণভোট, referendum, স্বৈরাচার, fascist, ফ্যাসিস্ট, ballot",
      hint: "vote, ভোট, government, সরকার, president, protest, আন্দোলন, andolon, candidate, প্রার্থী, party, দলীয়, leader, নেতা, neta, নেত্রী, opposition, বিরোধী, রাজপথ, constitution, সংবিধান, rally, সমাবেশ, মিছিল, modi, মোদি, hasina, হাসিনা, khaleda, খালেদা, democrat, republican, campaign, reform, সংস্কার, speaker, bill, law, আইন, debate, mp, এমপি, mayor, দল, রাষ্ট্র, state, sorkar, ভাষণ, speech, উপদেষ্টা, sanctions, নিষেধাজ্ঞা, উপজেলা, minister of, power, ক্ষমতা",
    },
    news: {
      sure: "breaking news, ব্রেকিং নিউজ, সংবাদ, songbad, journalist, সাংবাদিক, headline, শিরোনাম, সংবাদ সম্মেলন, press conference, prothom alo, প্রথম আলো, bbc, cnn, al jazeera, আল জাজিরা, reuters, সর্বশেষ খবর, latest news, live news, লাইভ সংবাদ, সংবাদপত্র, newspaper, somoy tv, সময় টিভি, jamuna tv, যমুনা টিভি, channel 24, ডেইলি স্টার, daily star",
      hint: "news, নিউজ, খবর, khobor, প্রতিবেদন, report, reporter, প্রতিবেদক, channel, চ্যানেল, live update, বিস্তারিত, bistarito, সর্বশেষ, এক নজরে, editor, সম্পাদক, coverage, জানা গেছে, according to",
    },
    violence: {
      sure: "murder, হত্যা, খুন, killed, নিহত, nihoto, rape, ধর্ষণ, accident, দুর্ঘটনা, durghotona, লাশ, dead body, মরদেহ, stabbed, shot dead, shooting, গুলিবিদ্ধ, terrorist, সন্ত্রাসী, kidnap, অপহরণ, robbery, ডাকাতি, ছিনতাই, gang, bomb, বোমা, massacre, suicide, আত্মহত্যা, airstrike, হামলায়, মৃতদেহ, found dead, body was found, bodies, hit and run, কুপিয়ে, পিটিয়ে, অগ্নিকাণ্ড, stabbing, gunman, gunmen, নিখোঁজ, hostage, জিম্মি, ছুরিকাঘাত",
      hint: "injured, আহত, arrest, গ্রেপ্তার, গ্রেফতার, police, পুলিশ, fire, আগুন, attack, হামলা, war, যুদ্ধ, blood, রক্ত, death, মৃত্যু, crime, অপরাধ, victim, missile, crash, সংঘর্ষ, মারধর, গুলি, চাপায়, ধাক্কায়, missing, dead, died, মারা, body, fight, gun, weapon, অস্ত্র, মামলা, আসামি, court, জেল, prison, thief, চোর, উদ্ধার, explosion, বিস্ফোরণ",
    },
    movies: {
      sure: "movie, মুভি, cinema, সিনেমা, film, ফিল্ম, চলচ্চিত্র, natok, নাটক, trailer, ট্রেলার, teaser, টিজার, actor, অভিনেতা, actress, অভিনেত্রী, নায়ক, নায়িকা, bollywood, বলিউড, hollywood, হলিউড, dhallywood, ঢালিউড, tollywood, netflix, নেটফ্লিক্স, web series, ওয়েব সিরিজ, box office, shakib khan, শাকিব খান, shah rukh khan, শাহরুখ খান, salman khan, সালমান খান, anime, kdrama, k drama, marvel, disney, hoichoi, হইচই, chorki, চরকি, অভিনয়, অভিনয়ে, sequel, সিক্যুয়েল, oscar, অস্কার, screenplay, চিত্রনাট্য, prime video, hbo, afran nisho, আফরান নিশো, mosharraf karim, মোশাররফ করিম, chanchal chowdhury, চঞ্চল চৌধুরী, jaya ahsan, জয়া আহসান, siam ahmed, সিয়াম আহমেদ, oppenheimer, christopher nolan, সিনেমা হল, cineplex, সিনেপ্লেক্স, imdb, প্রেক্ষাগৃহ",
      hint: "episode, পর্ব, season, সিজন, scene, দৃশ্য, director, পরিচালক, series, সিরিজ, drama, ড্রামা, hero, হিরো, star, তারকা, release, মুক্তি, screen, watched, acting, cast, award, পুরস্কার, role, চরিত্র, character, ending, plot, গল্প, audience, দর্শক, show, শো, murphy, theatre",
    },
    music: {
      sure: "music, মিউজিক, song, গান, gaan, singer, গায়ক, গায়িকা, সংগীত, সঙ্গীত, কণ্ঠশিল্পী, concert, কনসার্ট, album, অ্যালবাম, lyrics, লিরিক্স, guitar, গিটার, music video, spotify, rapper, piano, rabindra sangeet, রবীন্দ্রসংগীত, নজরুলগীতি, arijit singh, অরিজিৎ সিং, taylor swift, bts, coke studio, কোক স্টুডিও, artcell, আর্টসেল, warfaze, ওয়ারফেজ, shironamhin, শিরোনামহীন, ayub bachchu, আইয়ুব বাচ্চু, nogor baul, নগর বাউল, tahsan, তাহসান, habib wahid, হাবিব ওয়াহিদ, গেয়েছেন, গাইলেন, acoustic, ukulele, উকুলেলে, karaoke, drummer, লালনগীতি, কাওয়ালি, qawwali, harmonium, হারমোনিয়াম, orchestra",
      hint: "band, ব্যান্ড, শিল্পী, tune, সুর, melody, rap, র‍্যাপ, remix, cover, vocal, stage, beat, playlist, sang, singing, sing, drums, live at, chorus, listen, শুনুন, শুনতে, headphones, violin, বাঁশি",
    },
    religion: {
      sure: "islam, ইসলাম, islamic, ইসলামিক, ইসলামী, quran, কুরআন, কোরআন, hadith, হাদিস, হাদীস, namaz, নামাজ, নামায, salah, ramadan, রমজান, রমাদান, mosque, মসজিদ, masjid, waz mahfil, ওয়াজ, মাহফিল, hajj, হজ, umrah, উমরাহ, prophet, নবী, রাসূল, রাসুল, সুন্নাহ, sunnah, জান্নাত, jannah, জাহান্নাম, puja, পূজা, মন্দির, hindu temple, church, গির্জা, bible, বাইবেল, jesus, gita, গীতা, buddha, বুদ্ধ, সূরা, surah, আয়াত, হুজুর, মাওলানা, maulana, ঈমান, tafsir, তাফসির, fajr, ফজর, ফজরের, যোহর, maghrib, মাগরিব, এশার নামাজ, jummah, জুমা, জুম্মা, rakat, rakats, রাকাত, zakat, যাকাত, iftar, ইফতার, sehri, সেহরি, সাহরি, taraweeh, তারাবি, kaaba, কাবা, mecca, makkah, মক্কা, madinah, মদিনা, দরুদ, তাহাজ্জুদ, tahajjud, সিজদা, দুর্গাপূজা, durga puja, saraswati, সরস্বতী, krishna, কৃষ্ণ, christmas, বড়দিন, ramayana, quranic, ইস্তেগফার, astaghfirullah",
      hint: "allah, আল্লাহ, dua, দোয়া, দুআ, eid, ঈদ, রোজা, roja, prayer, pray, ইবাদত, হালাল, halal, হারাম, haram, sin, গুনাহ, সওয়াব, faith, god, muslim, মুসলিম, মুসলমান, hindu, হিন্দু, christian, আলহামদুলিল্লাহ, সুবহানাল্লাহ, ধর্ম, dhormo, আমল, আসর, নেকি, blessing, বরকত, রহমত, আখিরাত, পরকাল, কবর, islamer, খোদা, সৃষ্টিকর্তা, ভগবান, ঈশ্বর, রিজিক, imam, ইমাম",
    },
    food: {
      sure: "recipe, রেসিপি, cooking, রান্না, ranna, biryani, বিরিয়ানি, kacchi, কাচ্চি, restaurant, রেস্টুরেন্ট, রেস্তোরাঁ, baking, chef, শেফ, ingredients, উপকরণ, street food, স্ট্রিট ফুড, burger, বার্গার, pizza, পিৎজা, পিজ্জা, khichuri, খিচুড়ি, food blogger, ফুড ব্লগার, food review, kebab, কাবাব, ভর্তা, পিঠা, pitha, dessert, মিষ্টান্ন, breakfast recipe, cheesecake, ফুচকা, fuchka, tablespoon, teaspoon, টেবিল চামচ, চা চামচ, marinate, ম্যারিনেট, ফুড ভ্লগ, food vlog, cookies, pastry, পেস্ট্রি, noodles, নুডলস, pasta, পাস্তা, নেহারি, পরোটা, paratha, হালিম, shawarma, শর্মা, buffet, বুফে, ইলিশ ভাজা, panta ilish, চটপটি, সমুচা, রসগোল্লা, roshogolla",
      hint: "food, খাবার, khabar, cake, কেক, delicious, tasty, মজাদার, সুস্বাদু, dinner, lunch, breakfast, নাস্তা, মাংস, chicken, চিকেন, beef, গরুর, মাছ, মসলা, চামচ, spoon, oven, menu, মেনু, taste, স্বাদ, রসুন, পেঁয়াজ, তেল, sauce, kitchen, flour, salt, sugar, egg, butter, fry, boil, bake, garlic, onion, ginger, pinch, cup, ময়দা, লবণ, চিনি, ডিম, ভাজা, সিদ্ধ, মরিচ, আদা, চা, tea, coffee, কফি, দই, দুধ, milk, cheese, spicy, ঝাল, মিষ্টি, sweet, ইলিশ, ভাত, rice, hungry, খেতে, juice, soup, স্যুপ, cooked",
    },
    tech: {
      sure: "technology, প্রযুক্তি, smartphone, স্মার্টফোন, iphone, আইফোন, android, অ্যান্ড্রয়েড, laptop, ল্যাপটপ, software, সফটওয়্যার, programming, প্রোগ্রামিং, programmer, প্রোগ্রামার, web developer, web development, javascript, python code, artificial intelligence, কৃত্রিম বুদ্ধিমত্তা, chatgpt, চ্যাটজিপিটি, openai, gemini ai, machine learning, robot, রোবট, robotics, gadget, গ্যাজেট, arduino, github, hacker, হ্যাকার, cyber security, সাইবার, processor, প্রসেসর, graphics card, samsung galaxy, xiaomi, শাওমি, operating system, wifi router, google pixel, windows 11, linux, macbook, ম্যাকবুক, snapdragon, 5g, data science, ডেটা সায়েন্স, react native, api key, neural network, deepfake, ডিপফেক, smartwatch, স্মার্টওয়াচ, airpods, coder, কোডার, database, ডেটাবেজ, drone, ড্রোন, cloud computing, open source, ui ux",
      hint: "computer, কম্পিউটার, app, অ্যাপ, internet, ইন্টারনেট, code, coding, কোডিং, developer, ডেভেলপার, mobile, মোবাইল, camera, ক্যামেরা, battery, ব্যাটারি, update, আপডেট, website, ওয়েবসাইট, google, গুগল, ai, এআই, digital, ডিজিটাল, device, ram, server, সার্ভার, python, startup, pixel, phone, ফোন, charger, চার্জার, chip, screen, windows, pro max, browser, password, পাসওয়ার্ড, wifi, ওয়াইফাই, ওয়েবসাইট বানিয়ে, tool, tools, samsung, স্যামসাং, apple, robot vacuum, 3d, tutorial",
    },
    education: {
      sure: "exam, পরীক্ষা, porikkha, university, বিশ্ববিদ্যালয়, hsc, এইচএসসি, ssc, এসএসসি, scholarship, স্কলারশিপ, বৃত্তি, syllabus, সিলেবাস, admission test, ভর্তি পরীক্ষা, ভর্তিচ্ছু, buet, বুয়েট, medical admission, শিক্ষার্থী, shikkharthi, শিক্ষা মন্ত্রণালয়, ielts, gpa, জিপিএ, classroom, শ্রেণিকক্ষ, lecture, পাঠ্যবই, homework, campus, ক্যাম্পাস, ঢাবি, ঢাকা বিশ্ববিদ্যালয়, du admission, model test, মডেল টেস্ট, mcq, এমসিকিউ, grammar, গ্রামার, vocabulary, semester, সেমিস্টার, thesis, থিসিস, professor, অধ্যাপক, sat exam, olympiad, অলিম্পিয়াড, convocation, সমাবর্তন, graduation ceremony, masters degree, phd, পিএইচডি",
      hint: "school, স্কুল, college, কলেজ, student, ছাত্র, ছাত্রী, teacher, শিক্ষক, result, রেজাল্ট, ফলাফল, ফল, ভর্তি, admission, course, কোর্স, class, ক্লাস, study, পড়াশোনা, porashona, শিক্ষা, education, math, গণিত, english, book, বই, degree, learn, অধ্যায়, chapter, suggestion, সাজেশন, notes, নোট, teachers, lesson, পাঠ, subject, বিষয়, science group, marks, নম্বর, batch, ব্যাচ, du, tuition, টিউশন, quiz, কুইজ, graduate, physics",
    },
    jobs: {
      sure: "job circular, জব সার্কুলার, নিয়োগ বিজ্ঞপ্তি, নিয়োগ, niyog, চাকরি, চাকরির, chakri, chakrir, vacancy, we are hiring, now hiring, hiring, bcs, বিসিএস, job interview, চাকরিপ্রার্থী, curriculum vitae, recruitment, linkedin, career advice, ক্যারিয়ার, walk in interview, job vacancy, remote job, রিমোট জব, চাকরিচ্যুত, layoff, layoffs, part time job, পার্ট টাইম, full time, ফুল টাইম, ngo job, সরকারি চাকরি, junior officer, সিনিয়র অফিসার, internship, ইন্টার্নশিপ, job offer",
      hint: "job, জব, interview, ইন্টারভিউ, salary, বেতন, beton, apply, আবেদন, abedon, deadline, career, resume, cv, সিভি, position, পদ, experience, অভিজ্ঞতা, office, অফিস, candidate, employee, কর্মী, intern, officer, অফিসার, junior, senior, manager, ম্যানেজার, accountant, skills, দক্ষতা, join our team, boss, বস, প্রার্থীদের, qualification, যোগ্যতা, years experience",
    },
    money: {
      sure: "business idea, ব্যবসা, bebsha, byabsa, investment, বিনিয়োগ, investor, stock market, শেয়ারবাজার, শেয়ার বাজার, crypto, ক্রিপ্টো, bitcoin, বিটকয়েন, forex, ফরেক্স, freelancing, ফ্রিল্যান্সিং, freelancer, ফ্রিল্যান্সার, entrepreneur, উদ্যোক্তা, economy, অর্থনীতি, inflation, মূল্যস্ফীতি, online income, অনলাইন ইনকাম, passive income, remittance, রেমিট্যান্স, trading, ট্রেডিং, gold price, সোনার দাম, স্বর্ণের দাম, bank loan, রপ্তানি, আমদানি, interest rate, সুদের হার, রিজার্ভ, revenue, venture capital, share price, dividend, লভ্যাংশ, ethereum, binance, বাইন্যান্স, affiliate marketing, অ্যাফিলিয়েট, dropshipping, ড্রপশিপিং, ecommerce, ই কমার্স, real estate, mutual fund, জিডিপি, gdp",
      hint: "business, বিজনেস, income, ইনকাম, আয়, profit, লাভ, loan, ঋণ, bank, ব্যাংক, money, টাকা, dollar, ডলার, market, বাজার, tax, কর, budget, বাজেট, million, কোটি, লাখ, company, কোম্পানি, invest, marketing, মার্কেটিং, sell, বিক্রি, earn, earning, customer, গ্রাহক, export, import, saving, সঞ্চয়, মুনাফা, cost, খরচ, রাজস্ব, sales, brand, ব্র্যান্ড, client, ক্লায়েন্ট, rich, ধনী, দাম বাড়লো",
    },
    shopping: {
      sure: "discount, ডিসকাউন্ট, মূল্যছাড়, free delivery, ফ্রি ডেলিভারি, cash on delivery, ক্যাশ অন ডেলিভারি, home delivery, হোম ডেলিভারি, order now, অর্ডার করুন, অর্ডার করতে, flash sale, special offer, স্পেশাল অফার, বিশেষ অফার, limited offer, limited stock, সীমিত স্টক, buy one get one, black friday, pre order, প্রি অর্ডার, daraz, দারাজ, wholesale, পাইকারি, inbox to order, inbox for order, ইনবক্স করুন, ইনবক্সে যোগাযোগ, সারা দেশে ডেলিভারি, সারাদেশে, cod available, restock, রিস্টক, hot deal, best price, সেরা দামে, voucher, ভাউচার, coupon, কুপন, combo offer, কম্বো, প্রিমিয়াম কোয়ালিটি, premium quality",
      hint: "offer, অফার, order, অর্ডার, price, দাম, dam, মূল্য, ছাড়, sale, সেল, inbox, ইনবক্স, delivery, ডেলিভারি, stock, স্টক, collection, কালেকশন, product, পণ্য, প্রোডাক্ট, shop, শপ, quality, size, available, buy, কিনুন, হোয়াটসঅ্যাপ, pieces, piece, পিস, tk, bdt, কোয়ালিটি, premium, প্রিমিয়াম, প্রিমিয়াম কোয়ালিটির, কিনতে, কিনলে, gift, গিফট, warranty, ওয়ারেন্টি, original, অরিজিনাল, seller, page link, whatsapp, অফারে, color, সাইজ",
    },
    health: {
      sure: "health tips, স্বাস্থ্য, shasthyo, fitness, ফিটনেস, workout, ব্যায়াম, gym, জিম, diet plan, ডায়েট, diabetes, ডায়াবেটিস, cancer, ক্যান্সার, vitamin, ভিটামিন, weight loss, ওজন কমানো, yoga, ইয়োগা, symptoms, উপসর্গ, রোগী, চিকিৎসক, চিকিৎসা, chikitsa, dengue, ডেঙ্গু, covid, করোনা, vaccine, টিকা, mental health, মানসিক স্বাস্থ্য, blood pressure, উচ্চ রক্তচাপ, physiotherapy, calories, ক্যালোরি, protein, প্রোটিন, blood donor, রক্তদান, nutrition, পুষ্টি, পুষ্টিবিদ, health benefits, স্বাস্থ্য উপকারিতা, রোগ প্রতিরোধ, immunity, surgery, সার্জারি, অপারেশন, gastric, গ্যাস্ট্রিক, migraine, মাইগ্রেন, cholesterol, কোলেস্টেরল, obesity, anxiety, depression, ডিপ্রেশন, বিষণ্নতা, heart attack, হার্ট অ্যাটাক, stroke, স্ট্রোক, antibiotic, অ্যান্টিবায়োটিক, pregnancy, গর্ভাবস্থা, push ups, cardio, bodybuilding",
      hint: "health, doctor, ডাক্তার, hospital, হাসপাতাল, medicine, ওষুধ, ঔষধ, disease, রোগ, pain, ব্যথা, ওজন, exercise, sleep, ঘুম, muscle, heart, skin, stress, patient, treatment, body, শরীর, kidney, কিডনি, ক্ষতি, উপকারিতা, উপকার, fever, জ্বর, cough, কাশি, doctors, walking, হাঁটা, ঘুমালে, খালি পেটে, oxygen, bones, হাড়, sugar level, blood, eye, চোখের, teeth, দাঁত, injection, weight, healthy, স্বাস্থ্যকর, recovery, therapy",
    },
    travel: {
      sure: "travel, ট্রাভেল, traveller, ভ্রমণ, vromon, bhromon, tourist, পর্যটক, পর্যটন, tourism, coxs bazar, কক্সবাজার, sajek, সাজেক, bandarban, বান্দরবান, sundarban, সুন্দরবন, saint martin, সেন্টমার্টিন, resort, রিসোর্ট, visa, ভিসা, passport, পাসপোর্ট, trekking, ট্রেকিং, hiking, waterfall, ঝর্ণা, tour package, ট্যুর প্যাকেজ, air ticket, বিমান টিকিট, itinerary, backpacking, ট্যুরিস্ট, srimangal, sreemangal, শ্রীমঙ্গল, tea garden, tea gardens, চা বাগান, kuakata, কুয়াকাটা, rangamati, রাঙ্গামাটি, খাগড়াছড়ি, darjeeling, দার্জিলিং, kashmir, কাশ্মীর, maldives, মালদ্বীপ, bali trip, travel agency, ট্রাভেল এজেন্সি, travel vlog, road trip, রোড ট্রিপ, camping, ক্যাম্পিং, hostel booking, tour plan, ট্যুর প্ল্যান, houseboat, হাউসবোট, টাঙ্গুয়ার হাওর",
      hint: "tour, ট্যুর, trip, ট্রিপ, hotel, হোটেল, flight, ফ্লাইট, mountain, পাহাড়, beach, sea, সমুদ্র, airport, বিমানবন্দর, sylhet, সিলেট, island, দ্বীপ, guide, adventure, sunset, abroad, বিদেশ, hill, lake, লেক, nepal, নেপাল, thailand, থাইল্যান্ড, dubai, দুবাই, malaysia, মালয়েশিয়া, days in, view, river, নদী, ঘুরতে, ঘুরে, garden, ticket, টিকিট, explore, vacation, ছুটি, city, hill tracts, train, ট্রেন",
    },
    comedy: {
      sure: "meme, মিম, funny, ফানি, comedy, কমেডি, comedian, joke, জোকস, কৌতুক, koutuk, troll, ট্রল, prank, প্র্যাঙ্ক, standup comedy, funny video, ফানি ভিডিও, হাসির ভিডিও, roast video, রোস্ট, মজার ভিডিও, memes, মিমস, dank, stand up comedian, funny meme, মজার মিম, হাসতে হাসতে, hese gelam, comedy show, কমেডি শো, satire, parody",
      hint: "lol, haha, হাহা, হাসির, hashi, হাসতে, মজার, mojar, humor, hilarious, roast, laugh, rofl, lmao, pov, be like, when mom, হাসি, hasi, funniest, moja, মজা, lmfao",
    },
    fashion: {
      sure: "fashion, ফ্যাশন, makeup, মেকআপ, skincare, স্কিনকেয়ার, skin care, saree, শাড়ি, sharee, lipstick, লিপস্টিক, hairstyle, হেয়ারস্টাইল, jewelry, jewellery, জুয়েলারি, গয়না, three piece, থ্রি পিস, kurti, কুর্তি, lehenga, লেহেঙ্গা, outfit, perfume, পারফিউম, sunscreen, সানস্ক্রিন, face wash, ফেসওয়াশ, serum, beauty parlour, পার্লার, জামদানি, jamdani, কাতান, বেনারসি, মেহেদি ডিজাইন, mehndi, hijab, হিজাব, borka, বোরকা, abaya, আবায়া, gown, গাউন, foundation shade, concealer, eyeliner, আইলাইনার, nail art, sneakers, স্নিকার্স, ootd, runway, hair care, চুলের যত্ন, ত্বকের যত্ন, face pack, ফেসপ্যাক",
      hint: "dress, ড্রেস, জামা, পাঞ্জাবি, panjabi, beauty, বিউটি, hair, চুল, skin, ত্বক, style, স্টাইল, design, ডিজাইন, model, মডেল, shoes, জুতা, fabric, কাপড়, রূপচর্চা, cream, ক্রিম, wear, cotton, earrings, কানের দুল, necklace, bag, ব্যাগ, watch, ঘড়ি, shirt, শার্ট, t shirt, টি শার্ট, jeans, জিন্স, look, লুক, glow, gold, colour, সেলাই, হাতে আঁকা, silk, সিল্ক",
    },
    gaming: {
      sure: "gaming, গেমিং, gamer, গেমার, gameplay, গেমপ্লে, free fire, ফ্রি ফায়ার, pubg, পাবজি, minecraft, মাইনক্রাফট, playstation, xbox, esports, ইস্পোর্টস, mobile legends, valorant, gta, roblox, fortnite, call of duty, efootball, clash of clans, nintendo, steam deck, solo queue, ranked match, mlbb, battle royale, booyah, বুইয়া, dota, league of legends, counter strike, cs2, ps5, elden ring, twitch, boss fight, red dead, assassins creed, game pass, speedrun, noob, controller, diamond top up, ডায়মন্ড টপ আপ, uc top up",
      hint: "game, গেম, player, প্লেয়ার, level, লেভেল, tournament, টুর্নামেন্ট, stream, লাইভ স্ট্রিম, rank, server, console, squad, skin, mythic, headshot, queue, guild, গিল্ড, lobby, boss, skins, map, ম্যাপ, gg, win streak, pc build, fps, steam",
    },
    science: {
      sure: "science, বিজ্ঞান, biggan, scientist, বিজ্ঞানী, nasa, নাসা, মহাকাশ, মহাবিশ্ব, galaxy, physics, পদার্থবিজ্ঞান, chemistry, রসায়ন, biology, জীববিজ্ঞান, quantum, কোয়ান্টাম, astronomy, black hole, ব্ল্যাক হোল, telescope, টেলিস্কোপ, einstein, আইনস্টাইন, evolution theory, dna, fossil, spacecraft, satellite launch, climate change, জলবায়ু পরিবর্তন, volcano, আগ্নেয়গিরি, dinosaur, ডাইনোসর, asteroid, গ্রহাণু, eclipse, চন্দ্রগ্রহণ, সূর্যগ্রহণ, solar system, সৌরজগৎ, spacex, স্পেসএক্স, মঙ্গল গ্রহ, gravity, মহাকর্ষ, microscope, bacteria, ব্যাকটেরিয়া, nobel prize, নোবেল, mathematics, black holes",
      hint: "research, গবেষণা, গবেষক, planet, গ্রহ, universe, space, earth, পৃথিবী, moon, চাঁদ, experiment, discovery, আবিষ্কার, theory, তত্ত্ব, energy, শক্তি, atom, rocket, রকেট, laboratory, species, mars, sun, সূর্য, scientists, study finds, ocean, light years, temperature, তাপমাত্রা, virus, ভাইরাস, brain, মস্তিষ্ক, cell, human body, nature, data, drifting, centimetres",
    },
    vehicles: {
      sure: "motorcycle, মোটরসাইকেল, motorbike, মোটরবাইক, বাইকার, biker, yamaha, ইয়ামাহা, suzuki, সুজুকি, toyota, টয়োটা, royal enfield, রয়েল এনফিল্ড, tesla car, bmw, mercedes, মার্সিডিজ, ferrari, lamborghini, car review, bike review, hybrid car, sports car, automobile, horsepower, gearbox, bajaj pulsar, পালসার, r15, mt15, gixxer, জিক্সার, apache rtr, অ্যাপাচি, ktm, ducati, hyundai, হুন্ডাই, nissan, নিসান, mitsubishi, audi, porsche, electric car, electric vehicle, ইলেকট্রিক গাড়ি, test drive, formula 1, f1 race, superbike, dashcam, scooty, স্কুটি, ১৫০ সিসি, 150cc",
      hint: "car, গাড়ি, gari, bike, বাইক, engine, ইঞ্জিন, honda, হোন্ডা, driving, driver, ড্রাইভার, ride, রাইড, rider, রাইডার, mileage, মাইলেজ, helmet, হেলমেট, brake, ব্রেক, tyre, speed, fuel, racing, showroom, শোরুম, truck, ট্রাক, bus, বাস, scooter, road, highway, মহাসড়ক, traffic, ট্রাফিক, wheel, চাকা, petrol, পেট্রোল, অকটেন, octane, oil change, cc, সিসি, license, লাইসেন্স, garage",
    },
    animals: {
      sure: "বিড়াল, biral, kitten, cat lover, puppy, কুকুর, kukur, wildlife, বন্যপ্রাণী, চিড়িয়াখানা, elephant, crocodile, কুমির, rescue dog, pet animal, pet shop, veterinary, ভেটেরিনারি, parrot, টিয়া পাখি, aquarium, অ্যাকুরিয়াম, royal bengal tiger, রয়েল বেঙ্গল টাইগার, persian cat, german shepherd, my cat, my dog, my pet, kittens, puppies, dog breed, golden retriever, street dogs, cat food, pet food, rabbit, খরগোশ, পোষা প্রাণী, দুগ্ধ খামার, peacock, ময়ূর, dolphin, ডলফিন, giraffe, zebra, panda, penguin, পেঙ্গুইন, whale, তিমি, leopard, চিতাবাঘ, সুন্দরবনের বাঘ, meow, মিউ",
      hint: "cat, dog, bird, পাখি, pakhi, tiger, বাঘ, lion, সিংহ, animal, প্রাণী, পশু, pet, পোষা, snake, সাপ, cow, গরু, goat, ছাগল, fish, horse, ঘোড়া, zoo, হাতি, monkey, বানর, cats, dogs, vet, breed, rescued, adopt, paws, tail, birds, fur, wild, farm, খামার, হাঁস, মুরগি, বাছুর, feed, deer, হরিণ",
    },
    relationships: {
      sure: "marriage, বিয়ে, biye, wedding, ওয়েডিং, breakup, ব্রেকআপ, divorce, ডিভোর্স, তালাক, girlfriend, গার্লফ্রেন্ড, boyfriend, বয়ফ্রেন্ড, relationship, প্রেমিক, প্রেমিকা, ভালোবাসার মানুষ, valentine, ভ্যালেন্টাইন, love story, প্রেমের গল্প, দাম্পত্য, শ্বশুর, শাশুড়ি, newlywed, honeymoon, হানিমুন, engaged, engagement ring, anniversary, বিবাহবার্ষিকী, in laws, arranged marriage, long distance relationship, ex girlfriend, ex boyfriend, propose, প্রপোজ, বিবাহ, বিবাহিত, পরকীয়া, soulmate, dating, ডেটিং, mother in law, নবদম্পতি, কাবিন, biyer, গায়ে হলুদ, বৌভাত, pregnant wife",
      hint: "love, লাভ, ভালোবাসা, bhalobasha, valobasa, প্রেম, prem, husband, স্বামী, wife, স্ত্রী, বউ, bou, bride, groom, couple, কাপল, heart, crush, ক্রাশ, baby, সংসার, songsar, parents, romantic, রোমান্টিক, kiss, partner, সম্পর্ক, single, সিঙ্গেল, marry, married, loved, loves, trust, বিশ্বাস, heartbroken, cheating, jealous, pyar, valobashi, ভালোবাসি, মা বাবা, সন্তান, children, family, পরিবার, forever",
    },
  };

  // Sayings that only look like a topic. The longest phrase wins, so these
  // cover up the words inside them.
  const SAYINGS = "cats and dogs, food for thought, trump card, ball is in your court, piece of cake, game changer, long story short, part and parcel, love you, love you all, with love, thank god, oh my god, for god sake, good news, bad news, happy news";

  const SURE = 2;
  const HINT = 1;
  const THRESHOLDS = { careful: 3, balanced: 2, eager: 1 };

  // Ordinary words and names that sound like a topic word in the other script, such
  // as "viral" (বিড়াল) and "dhaka" (ধাক্কা). Found by running the 10,000 most common
  // English and 2,350 most common Bangla words through the matcher.
  const ALIKES = split(`
    services store stores stored note side sides person persons story stories range ranges ranger
    track tracks tracked tracker tracking trace sure videos regional original originally bar bars var
    cross crossing super safe safer basis boys bios string str orange boat boats boating davis prince
    portion portions novel novels gary moore qty strike strikes striking struck putting cafe prove
    proved probe buffer roger orgy gonna diverse jimmy soap holland camps tales tale restore restored
    combo joel luke webster webshots raid predict predicted cabin msgid roster mere lace folding gras
    deeper patrol surname dude dudes gazette prix curtis singh viral fare fares mustang mime joins
    niger bother scared scars laos scotty doris chores misty boarding consorting
    karim rana khabar khobor protein proteins partner partners sports breeding speed match matches
    crash stroke fisher speaker speakers
    করিম রানা ঢাকা খতম বৎস বৎসর তরল ধরন ধরণ গলদ করছ পড়ব পরব
  `);

  // Topic words that are also people's names. They say nothing in an author's
  // name, nor in a text after a name like "Saiful" or "Nazrul".
  const NAMES = new Set(split(`
    islam iman jannat jannatul puja pooja mim meem rasul rana
    ইসলাম ঈমান ইমান জান্নাত জান্নাতুল পূজা মিম মীম রাসুল রাসূল রানা
  `));
  const isName = (words, i, inAuthor) =>
    NAMES.has(words[i]) && (inAuthor || /(ul|ুল|uddin|উদ্দিন)$/.test(words[i - 1] ?? ""));

  const seeds = Object.entries(LEXICON).flatMap(([topic, { sure, hint }]) => [
    ...sure.split(", ").map((phrase) => ({ topic, phrase, weight: SURE, wary: true })),
    ...hint.split(", ").map((phrase) => ({ topic, phrase, weight: HINT, wary: true })),
  ]);
  const sayings = SAYINGS.split(", ").map((phrase) => ({ topic: null, phrase, weight: 0 }));

  // "#FreeFire" and "IPL2026" hide words that only show up once taken apart.
  const unpack = (text) =>
    text
      .replace(/#([\p{L}\p{M}\p{N}_]+)/gu, (_, tag) =>
        ` ${tag.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2")} `)
      .replace(/(\p{L})(\d{4})(?!\d)/gu, "$1 $2");

  // `fields` are the parts of a post: [{ text, sureOnly }]. The classifier
  // returns the topics it found, best first: [{ id, score, seed, words, clues }].
  // Building the index takes most of the time Scrolluma needs when Facebook opens,
  // so it waits until a post is read, and classifiers with the same words share it.
  let index = { key: null, find: null };

  function indexFor(learned, own) {
    const key = JSON.stringify([learned, own]);
    if (index.key !== key) {
      index = {
        key,
        find: createIndex([
          ...seeds,
          ...sayings,
          ...Object.entries(learned).flatMap(([topic, words]) =>
            words.map((phrase) => ({ topic, phrase, weight: HINT, isLearned: true, wary: true }))),
          ...own.map((id) => ({ topic: id, phrase: id.slice("own:".length), weight: Infinity })),
        ], ALIKES),
      };
    }
    return index.find;
  }

  function createClassifier({ strictness = "balanced", trust = {}, learned = {}, own = [] } = {}) {
    let find = null;

    return (fields) => {
      find ??= indexFor(learned, own);
      const topics = new Map(); // id -> Map(phrase -> { weight, said, isLearned })
      let length = 0;
      for (const { text, sureOnly } of fields) {
        const { words, hits } = find(unpack(text));
        if (!sureOnly) length += words.length;

        // The longest phrase wins: "free fire" is a game, not a fire.
        const taken = new Map(); // position -> length of the phrase that covers it
        for (const { start, length: size } of hits) {
          for (let i = start; i < start + size; i++) taken.set(i, Math.max(taken.get(i) ?? 0, size));
        }
        // One word counts once per topic, with its best weight.
        const best = new Map(); // "topic|position" -> hit
        for (const hit of hits) {
          const { entry, start, length: size } = hit;
          if (!entry.topic || taken.get(start) > size || (sureOnly && entry.weight < SURE)) continue;
          if (size === 1 && entry.weight !== Infinity && isName(words, start, sureOnly)) continue;
          const key = `${entry.topic}|${start}`;
          if (!best.has(key) || best.get(key).entry.weight < entry.weight) best.set(key, hit);
        }
        for (const { entry, start, length: size } of best.values()) {
          if (!topics.has(entry.topic)) topics.set(entry.topic, new Map());
          topics.get(entry.topic).set(entry.phrase, {
            weight: entry.weight * (trust[`topic:${entry.topic}:${entry.phrase}`] ?? 1),
            said: words.slice(start, start + size).join(" "),
            isLearned: entry.isLearned,
          });
        }
      }

      // Long posts touch on many things, so they need more evidence.
      const needed = THRESHOLDS[strictness] * Math.min(2.5, 1 + Math.max(0, length - 60) / 120);
      const scored = [...topics].map(([id, found]) => {
        const items = [...found.values()];
        const sum = (list) => list.reduce((total, { weight }) => total + weight, 0);
        return {
          id,
          score: sum(items),
          seed: sum(items.filter(({ isLearned }) => !isLearned)),
          words: [...new Set(items.sort((a, b) => b.weight - a.weight).map(({ said }) => said))],
          clues: [...found.keys()].map((phrase) => `topic:${id}:${phrase}`),
        };
      });
      const top = Math.max(0, ...scored.map(({ score }) => score).filter(Number.isFinite));
      return scored
        .filter(({ score }) => score >= needed - 0.01 && score >= top / 2)
        .sort((a, b) => b.score - a.score);
    };
  }

  // ---- Learning new words --------------------------------------------------

  const COMMON = new Set(split(`
    about after again also always another back because been before being best both come could does
    done down each even ever every everyone first from getting give going good great have here home
    into just know last like little long look made make many more most much must need never next
    night only other over people please really right same should since some someone something still
    such sure take than thank thanks that their them then there these they thing things think this
    those time today together tomorrow under until very want well went were what when where which
    while will with without work world would year years yesterday your yours friend friends happy
    photo video post page share comment follow live full part
    আমার আমাদের আমি আমরা আপনি আপনার আপনাদের তুমি তোমার তারা তাদের তিনি যারা যাদের এবং কিন্তু অথবা
    জন্য থেকে করে করা করেন করুন করবেন করতে করছে করেছে করেছেন হয়ে হয়েছে হচ্ছে হবে হতে ছিল ছিলেন
    আছে আছেন নেই নাই কেন কীভাবে কিভাবে কোথায় কখন এখন তখন যখন যদি তাহলে এটা এটি সেটা এখানে সেখানে
    অনেক সবাই সকল সবার কিছু কেউ একটা একটি একজন দুই তিন আজকে আজকের কালকে গতকাল দিন বছর সময় মানুষ
    ভালো সুন্দর খুব আরও আবার শুধু মাত্র সঙ্গে সাথে মধ্যে উপর নিচে পরে আগে বলে বলেন বলেছেন দেখুন দেখে ভিডিও
    amar amader apni apnar tumi tomar kintu jonno theke kore kora korbe hobe hoyeche ache nai keno
    kothay ekhon onek shobai sobai kichu ekta ekjon ajke kalke bhalo valo khub abar shudhu sathe pore
    age bole dekhen dekhun manush somoy shomoy
  `));
  // ---- Together with the AI --------------------------------------------------

  // How likely a topic must be before it counts.
  const CHANCES = { careful: 0.8, balanced: 0.5, eager: 0.25 };
  const MAX_WORD_SCORE = 4; // The most that words can count, as in tools/ai/build.py.

  // Joins what the words say (a classifier's answer, with strictness "eager") with
  // what the AI says (an answer of ai/brain.js). So topics without any known word
  // are found too, and a vague word that the AI finds out of place doesn't count.
  // A sure word counts in full: the AI is weak at Bangla in Latin letters.
  function combine(found, thought, strictness) {
    const byWords = new Map(found.map((topic) => [topic.id, topic]));
    const evidence = ({ score = 0 } = {}) => (score >= SURE ? MAX_WORD_SCORE : score);
    const odds = Object.entries(thought.odds).map(([id, value]) =>
      [id, value + thought.wordWeight * evidence(byWords.get(id))]);
    const highest = Math.max(...odds.map(([, value]) => value));
    const total = odds.reduce((sum, [, value]) => sum + Math.exp(value - highest), 0);
    const topics = odds
      .map(([id, value]) => ({ clues: [], words: [], ...byWords.get(id), id, chance: Math.exp(value - highest) / total }))
      .filter(({ id, chance }) => id !== "none" && chance >= CHANCES[strictness] && !thought.not.includes(id))
      .sort((a, b) => b.chance - a.chance);
    const own = found.filter(({ id }) => id.startsWith("own:"));
    for (const id of thought.own) {
      if (!own.some((topic) => topic.id === id)) own.push({ id, clues: [], words: [], chance: 1 });
    }
    return [...own, ...topics];
  }

  const SEED_WORDS = new Set(seeds.flatMap(({ phrase }) => split(phrase)));

  // What one post can teach. Only sure cases count, and only by the built-in
  // words, so a mistake can't feed on itself. Returns null if there is nothing.
  function lesson(text, topics) {
    const isSure = topics.length === 1 && topics[0].seed >= 3 && !topics[0].id.startsWith("own:");
    if (topics.length && !isSure) return null;
    const terms = [...new Set(split(unpack(text)))].filter(
      (word) => word.length >= 4 && !/\d/.test(word) && !COMMON.has(word) && !SEED_WORDS.has(word),
    );
    return terms.length >= 3 ? { topic: topics[0]?.id ?? "none", terms: terms.slice(0, 40) } : null;
  }

  return { createClassifier, combine, lesson, seeds };
})();
