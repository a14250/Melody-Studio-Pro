/* ============================================================================
 * 歌词对齐引擎（2.2.0）
 * ----------------------------------------------------------------------------
 * 用本地 whisper.cpp 识别歌曲人声得到时间轴，并把内嵌歌词（LRC / SYLT /
 * LYRICS / TTML / QRC / YRC…）作为「文本权威 + 时间权重」与识别结果融合：
 *
 *   1. 清洗：去 credits / 标题行 / 识别幻觉；繁转简；语气词归一（啦/喇/拉…）
 *   2. 文本匹配：内嵌歌词 ↔ ASR 片段 的 Needleman–Wunsch DP（bigram Dice）
 *   3. 内嵌时间权重：Theil–Sen 稳健仿射拟合评估内嵌时间轴一致性，
 *      残差大（时间轴与音频不符）时权重自动降为 0，只保留内嵌文本
 *   4. 音频对齐：STFT 对数谱正向通量 onset 包络把行首吸附到真实起音；
 *      人声频带能量持续低谷检测行尾，避免音节间短谷误截断
 *   5. 漏句补识别：未匹配歌词所在间隙自动裁窗二次 ASR，再吸附起音
 *   6. 批量模式：对多个素材顺序处理，可导出 .lrc 文件
 *
 * 纯前端模块（MS.lyricsAlign），不依赖 Electron 主进程；Node 下可单测 DSP。
 * ========================================================================== */
(function () {
  const MS = (window.MS = window.MS || {});
  const U = MS.util || (MS.util = {});
  const TRAD_PAIRS = "丟丢丣卯並并乗乘乹干乾干亁干亂乱亙亘亝斋亞亚亱夜亷廉亾亡佇伫佈布佔占併并來来侖仑侶侣侷局俁俣係系俔伣俠侠俥伡俬私俻备倀伥倆俩倈俫倉仓個个倐倏們们倖幸倣仿倫伦倸睬偉伟側侧偵侦偽伪傑杰傖伧傘伞備备傚效傢家傭佣傯偬傳传傴伛債债傷伤傾倾僂偻僅仅僉佥僊仙働动僑侨僕仆僞伪僥侥僨偾僱雇價价儀仪儁俊儂侬億亿儈侩儉俭儌侥儎傤儐傧儔俦儕侪儘尽償偿優优儲储儷俪儺傩儻傥儼俨兇凶兌兑兎兔兒儿兗兖兠兜內内兩两冄冉冊册冐冒冑胄冪幂冺泯凈净凍冻凜凛凢凡凱凯凴凭別别刦劫刧劫刪删刼劫剄刭則则剉锉剋克剎刹剏创剗刬剙创剛刚剝剥剮剐剳札剴剀創创剷铲剹戮劃划劄札劇剧劉刘劊刽劌刿劍剑劑剂劒剑効效勁劲勅敕勌倦動动務务勛勋勝胜勞劳勢势勦剿勩勚勱劢勳勋勵励勸劝勻匀匟炕匭匦匯汇匱匮匲奁匳奁區区協协卹恤卻却卽即厀膝厙厍厠厕厤历厭厌厰厂厲厉厴厣參参叄叁叢丛吒咤吚咿吳吴吶呐呂吕呌叫呪咒咊和咼呙員员哶咩唄呗唕唣唘启唚吣唸念啎忤問问啑喋啓启啗啖啞哑啟启啢唡啣衔喚唤喪丧喫吃喬乔單单喲哟嗁啼嗆呛嗇啬嗊唝嗎吗嗚呜嗩唢嗶哔嘆叹嘍喽嘑呼嘓啯嘔呕嘖啧嘗尝嘜唛嘠嘎嘩哗嘮唠嘯啸嘰叽嘵哓嘷嗥嘸呒嘽啴噁恶噉啖噓嘘噝咝噠哒噥哝噦哕噯嗳噲哙噴喷噸吨噹当嚀咛嚇吓嚌哜嚐尝嚕噜嚙啮嚥咽嚦呖嚨咙嚮向嚲亸嚳喾嚴严嚶嘤囀啭囁嗫囂嚣囅冁囈呓囉啰囌苏囑嘱囓啮囙因囪囱圅函圇囵國国圍围園园圓圆圖图團团坿附垜垛垻坝埡垭埰采執执堅坚堊垩堖垴堝埚堯尧報报場场塊块塋茔塏垲塒埘塗涂塚冢塟葬塢坞塤埙塲场塵尘塹堑墊垫墖塔墜坠墮堕墰坛墳坟墶垯墻墙墾垦壇坛壋垱壎埙壓压壘垒壙圹壚垆壜坛壞坏壟垄壠垅壢坜壩坝壪塆壯壮壺壶壻婿壼壸壽寿夘卯夠够夢梦夥伙夾夹奐奂奧奥奩奁奪夺奬奖奮奋奼姹妝妆妬妒妳你妷侄姉姊姍姗姙妊姦奸姪侄姸妍娛娱婁娄婣姻婦妇婬淫婭娅媍妇媧娲媯妫媼媪媽妈媿愧嫋袅嫗妪嫰嫩嫵妩嫺娴嫻娴嫿婳嬀妫嬃媭嬈娆嬋婵嬌娇嬙嫱嬝袅嬡嫒嬤嬷嬪嫔嬭奶嬰婴嬸婶嬾懒孃娘孌娈孫孙學学孼孽孿孪宂冗宮宫寀采寃冤寑寝寢寝實实寧宁審审寫写寬宽寳宝寵宠寶宝尅克將将專专尋寻對对導导尒尔尙尚尟鲜尠鲜尷尴屆届屍尸屓屃屛屏屜屉屢屡層层屨屦屬属屭屃岅坂岡冈峝峒峯峰峴岘島岛峽峡崍崃崑昆崗岗崙仑崢峥崬岽嵐岚嵗岁嶁嵝嶃崭嶄崭嶇岖嶔嵚嶗崂嶠峤嶢峣嶧峄嶨峃嶮崄嶸嵘嶺岭嶼屿嶽岳巋岿巒峦巔巅巖岩巰巯巵卮巹卺帀匝帋纸帥帅師师帬裙帳帐帶带幀帧幃帏幇帮幑徽幗帼幘帻幙幕幚帮幟帜幣币幫帮幬帱幹干幾几庫库庻庶庽寓廁厕廂厢廄厩廈厦廎庼廐厩廕荫廚厨廝厮廟庙廠厂廡庑廢废廣广廩廪廬庐廳厅廵巡廹迫廻回弒弑弔吊弳弪張张強强彆别彈弹彌弥彎弯彔录彙汇彞彝彠彟彥彦彫雕彲彨彿佛徃往後后徑径從从徠徕徧遍復复徵征徹彻怱匆怳恍恆恒恠怪恡吝恥耻悅悦悞悮悤匆悵怅悶闷悽凄惏婪惡恶惥恿惱恼惲恽惷蠢惻恻愛爱愜惬愨悫愴怆愷恺愽博愾忾慄栗態态慍愠慘惨慙惭慚惭慟恸慣惯慤悫慪怄慫怂慮虑慳悭慴慑慶庆慼戚慽戚慾欲憂忧憇憩憊惫憐怜憑凭憒愦憖慭憚惮憤愤憫悯憮怃憲宪憶忆懇恳應应懌怿懍懔懞蒙懟怼懣懑懨恹懲惩懶懒懷怀懸悬懺忏懼惧懾慑戀恋戇戆戔戋戞戛戧戗戩戬戰战戱戯戲戏戶户戹厄扞捍抝拗拋抛拚拼挩捝挱挲挵弄挾挟捄救捨舍捫扪捱挨捲卷掃扫掄抡掗挜掙挣掛挂採采掽碰揀拣揑捏揚扬換换揫揪揮挥揯搄揷插揹背搆构搇揿搉榷損损搖摇搗捣搤扼搥捶搨拓搯掏搵揾搶抢搾榨摃扛摑掴摜掼摟搂摯挚摳抠摶抟摺折摻掺撈捞撏挦撐撑撓挠撟挢撡操撣掸撥拨撦扯撫抚撲扑撳揿撻挞撾挝撿捡擁拥擄掳擇择擊击擋挡擔担擕携據据擠挤擣捣擧举擬拟擯摈擰拧擱搁擲掷擴扩擷撷擺摆擻擞擼撸擾扰攄摅攆撵攏拢攔拦攖撄攙搀攛撺攜携攝摄攢攒攣挛攤摊攩挡攪搅攬揽攷考敂叩敍叙敎教敓敚敗败敘叙敵敌數数敺驱斂敛斃毙斆敩斕斓斬斩斷断於于旂旗旣既旤祸旹时旾春昇升昬昏時时晉晋晝昼暈晕暉晖暘旸暢畅暫暂暱昵曄晔曆历曇昙曉晓曏向曖暧曠旷曡叠曨昽曬晒書书會会朞期朢望朧胧朮术朶朵東东杴锨枱台枴拐柵栅柺拐査查栁柳栞刊栢柏栰筏桒桑桮杯桺柳桿杆梔栀梘枧條条梟枭梲棁棄弃棊棋棖枨棗枣棟栋棧栈棲栖棶梾椏桠椗碇椶棕椷缄椾笺楊杨楓枫楥楦楨桢業业極极榘矩榦干榪杩榮荣榲榅榿桤構构槍枪槓杠槕桌槤梿槧椠槨椁槮椮槳桨槶椢槼椝樁桩樂乐樅枞樑梁樓楼標标樞枢樣样樧榝樳桪樸朴樹树樺桦樿椫橈桡橋桥橜橛機机橢椭橫横檁檩檉柽檔档檜桧檟槚檢检檣樯檮梼檯台檳槟檸柠檻槛櫃柜櫈凳櫓橹櫚榈櫛栉櫝椟櫞橼櫟栎櫥橱櫧槠櫨栌櫪枥櫫橥櫬榇櫱蘖櫳栊櫸榉櫻樱欄栏欅榉權权欏椤欒栾欖榄欝郁欞棂欵款欽钦歎叹歐欧歛敛歟欤歡欢歲岁歴历歷历歸归歿殁殀夭殘残殞殒殤殇殫殚殭僵殮殓殯殡殲歼殺杀殻壳殼壳毀毁毆殴毧绒毬球毿毵氂牦氈毡氊毡氌氇氣气氫氢氬氩氳氲氷冰氾泛汎泛汙污汚污決决沒没沖冲況况泝溯洩泄洶汹浹浃涇泾涖莅涗涚涼凉淒凄淚泪淛浙淥渌淨净淩凌淪沦淵渊淶涞淺浅渖沈渙涣減减渢沨渦涡測测渾浑湊凑湞浈湧涌湯汤湼涅溈沩準准溝沟溫温溮浉溳涢溼湿滄沧滅灭滌涤滎荥滙汇滛淫滬沪滯滞滲渗滷卤滸浒滻浐滾滚滿满漁渔漊溇漚沤漢汉漣涟漬渍漲涨漵溆漸渐漿浆潁颍潄漱潑泼潔洁潙沩潛潜潤润潯浔潰溃潷滗潿涠澀涩澁涩澆浇澇涝澐沄澗涧澠渑澤泽澦滪澩泶澮浍澱淀濁浊濃浓濇涩濕湿濘泞濚溁濛蒙濜浕濟济濤涛濫滥濰潍濱滨濶阔濺溅濼泺濾滤瀂澛瀅滢瀆渎瀉泻瀋沈瀏浏瀕濒瀘泸瀝沥瀟潇瀠潆瀦潴瀧泷瀨濑瀰弥瀲潋瀾澜灃沣灄滠灋法灑洒灕漓灘滩灝灏灠漤灣湾灤滦灧滟灩滟災灾為为烏乌烖灾烴烃無无煉炼煑煮煒炜煗暖煙烟煢茕煥焕煩烦煬炀熅煴熈熙熒荧熗炝熱热熲颎熾炽燁烨燄焰燈灯燉炖燒烧燙烫燜焖營营燦灿燬毁燭烛燴烩燻熏燼烬燾焘爍烁爐炉爗烨爛烂爭争爲为爺爷爾尔牀床牆墙牋笺牎窗牐闸牓榜牕窗牘牍牠它牴抵牽牵犖荦犛牦犢犊犧牺狀状狥徇狹狭狽狈猂悍猙狰猨猿猶犹猻狲獁犸獃呆獄狱獅狮獎奖獘毙獧狷獨独獪狯獫猃獮狝獰狞獲获獵猎獷犷獸兽獺獭獻献獼猕玀猡玅妙現现琖盏琱雕琺珐琿珲瑇玳瑋玮瑒玚瑣琐瑤瑶瑩莹瑪玛瑯琅瑲玱璉琏璡琎璢瑠璣玑璦瑷璫珰環环璵玙璸瑸璽玺璿璇瓊琼瓏珑瓔璎瓚瓒甌瓯甎砖甕瓮甖罂甞尝產产産产甦苏甯宁畂亩畆亩畝亩畢毕畧略畫画畮亩異异畱留畵画當当疇畴疊叠疎疏疘肛疿痱痐蛔痙痉痠酸痲痳痺痹痾疴瘂痖瘉愈瘋疯瘍疡瘓痪瘖喑瘞瘗瘡疮瘧疟瘮瘆瘲疭瘺瘘瘻瘘療疗癄憔癅瘤癆痨癇痫癈废癉瘅癒愈癘疠癟瘪癡痴癢痒癤疖癥症癧疬癩癞癬癣癭瘿癮瘾癰痈癱瘫癲癫發发皁皂皐皋皚皑皜皓皰疱皷鼓皸皲皺皱盃杯盇盍盌碗盜盗盞盏盡尽監监盤盘盧卢盪荡眎视眞真眡视眥眦眾众睏困睜睁睞睐睠眷睪睾瞇眯瞖翳瞘眍瞞瞒瞭了瞶瞆瞼睑矁瞅矇蒙矓眬矙瞰矚瞩矯矫矽硅砲炮硃朱硜硁硤硖硨砗硯砚碕埼碩硕碪砧碭砀碸砜確确碼码磑硙磚砖磟碌磠硵磣碜磧碛磯矶磽硗礄硚礆硷礎础礙碍礦矿礪砺礫砾礬矾礱砻祕秘祘算祿禄禍祸禎祯禕祎禡祃禦御禪禅禮礼禰祢禱祷禿秃秈籼秊年秌秋秖只稅税稈秆稉粳稜棱稟禀稬糯稭秸種种稱称稾稿穀谷穌稣積积穎颖穠秾穡穑穢秽穤糯穨颓穩稳穫获穭穞穽阱窓窗窩窝窪洼窮穷窯窑窰窑窵窎窶窭窺窥窻窗竄窜竅窍竇窦竈灶竊窃竝并竢俟竪竖競竞筆笔筍笋筞策筧笕筩筒筯箸箇个箋笺箏筝箒帚箠棰節节範范築筑篋箧篔筼篛箬篠筿篤笃篩筛篳筚簀箦簍篓簑蓑簒篡簞箪簡简簣篑簫箫簮簪簷檐簹筜簽签簾帘籃篮籌筹籐藤籙箓籛篯籜箨籟籁籠笼籤签籩笾籪簖籬篱籮箩籲吁粃秕粧妆粵粤糉粽糝糁糞粪糧粮糰团糲粝糴籴糶粜糹纟糾纠紀纪紂纣約约紅红紆纡紇纥紈纨紉纫紋纹納纳紐纽紓纾純纯紕纰紖纼紗纱紘纮紙纸級级紛纷紜纭紝纴紡纺紥扎紮扎細细紱绂紲绁紳绅紵纻紹绍紺绀紼绋紿绐絀绌終终絃弦組组絆绊絎绗絏绁結结絕绝絛绦絝绔絞绞絡络絢绚給给絨绒絰绖統统絲丝絳绛絶绝絹绢綁绑綃绡綆绠綈绨綉绣綌绤綏绥綑捆經经綜综綞缍綠绿綢绸綣绻綫线綬绶維维綯绹綰绾綱纲網网綳绷綴缀綵彩綸纶綹绺綺绮綻绽綽绰綾绫綿绵緄绲緇缁緊紧緋绯緐繁緑绿緒绪緓绬緔绱緗缃緘缄緙缂線线緜绵緝缉緞缎締缔緡缗緣缘緥褓緦缌編编緩缓緬缅緯纬緱缑緲缈練练緶缏緹缇緻致緼缊縈萦縉缙縊缢縋缒縐绉縑缣縕缊縗缞縛缚縝缜縞缟縟缛縣县縧绦縫缝縭缡縮缩縱纵縲缧縴纤縵缦縶絷縷缕縹缥總总績绩繃绷繅缫繆缪繒缯織织繕缮繖伞繙翻繚缭繞绕繡绣繢缋繦襁繩绳繪绘繫系繭茧繮缰繯缳繰缲繳缴繹绎繼继繽缤繾缱纇颣纈缬纊纩續续纍累纏缠纓缨纔才纖纤纘缵纜缆缐线缽钵罇樽罈坛罋瓮罌罂罎坛罰罚罵骂罷罢罸罚羅罗羆罴羈羁羋芈羗羌羢绒羣群羥羟羨羡義义羶膻翄翅習习翫玩翬翚翶翱翹翘翽翙耡锄耬耧耮耢聖圣聞闻聯联聰聪聲声聳耸聵聩聶聂職职聹聍聽听聾聋肅肃肎肯肐胳肧胚胷胸脃脆脅胁脇胁脈脉脗吻脛胫脣唇脩修脫脱脹胀腁胼腎肾腖胨腡脶腦脑腫肿腳脚腸肠膃腽膓肠膕腘膚肤膠胶膩腻膽胆膾脍膿脓臈腊臉脸臋臀臍脐臏膑臕膘臘腊臙胭臚胪臝裸臟脏臠脔臢臜臥卧臨临臯皋臺台與与興兴舉举舊旧舖铺舘馆舩船艙舱艢樯艤舣艦舰艪橹艫舻艱艰艷艳芲花芻刍茘荔茲兹荊荆荳豆莊庄莖茎莢荚莧苋菫堇華华菴庵菸烟萇苌萊莱萬万萲萱萴荝萵莴葉叶葒荭葠参葤荮葦苇葯药葷荤蒐搜蒓莼蒔莳蒕蒀蒞莅蒼苍蓀荪蓆席蓋盖蓡参蓮莲蓯苁蓴莼蓽荜蔔卜蔕蒂蔘参蔞蒌蔣蒋蔥葱蔦茑蔭荫蕁荨蕆蒇蕎荞蕒荬蕓芸蕕莸蕘荛蕚萼蕢蒉蕩荡蕪芜蕭萧蕷蓣蕿萱薀蕰薈荟薊蓟薌芗薑姜薔蔷薘荙薟莶薦荐薩萨薴苧薹苔薺荠藍蓝藎荩藝艺藥药藪薮藴蕴藶苈藹蔼藺蔺藼萱蘀萚蘄蕲蘆芦蘇苏蘊蕴蘋苹蘐萱蘓苏蘚藓蘞蔹蘢茏蘤花蘭兰蘺蓠蘿萝虆蔂處处虛虚虜虏號号虧亏虯虬蚘蛔蛕蛔蛺蛱蛻蜕蜆蚬蜋螂蜖蛔蜨蝶蝕蚀蝟猬蝦虾蝨虱蝯猿蝱虻蝸蜗螄蛳螎融螞蚂螡蚊螢萤螻蝼螿螀蟁蚊蟄蛰蟇蟆蟈蝈蟎螨蟣虮蟬蝉蟯蛲蟲虫蟶蛏蟻蚁蠁蚃蠅蝇蠆虿蠍蝎蠏蟹蠐蛴蠑蝾蠒茧蠔蚝蠟蜡蠣蛎蠨蟏蠭蜂蠱蛊蠶蚕蠻蛮衂衄衆众衇脉衊蔑術术衕同衚胡衛卫衝冲衞卫衺邪袞衮袟帙袵衽裊袅裌袷裏里補补裝装裠裙裡里製制複复褌裈褘袆褭袅褲裤褳裢褸褛褻亵襃褒襇裥襉裥襍杂襏袯襖袄襝裣襠裆襤褴襪袜襬摆襯衬襲袭襴襕覇霸覈核覊羁見见覎觃規规覓觅覔觅視视覘觇覡觋覥觍覦觎覩睹親亲覬觊覯觏覲觐覷觑覺觉覽览覿觌觀观觝抵觴觞觶觯觸触訁讠訂订訃讣計计訊讯訌讧討讨訐讦訒讱訓训訕讪訖讫託托記记訛讹訝讶訟讼訣诀訥讷訩讻訪访設设許许訴诉訶诃診诊註注証证詁诂詆诋詎讵詐诈詒诒詔诏評评詖诐詗诇詘诎詛诅詞词詠咏詡诩詢询詣诣試试詩诗詫诧詬诟詭诡詮诠詰诘話话該该詳详詵诜詶酬詼诙詿诖誄诔誅诛誆诓誇夸誌志認认誑诳誒诶誕诞誖悖誘诱誚诮語语誠诚誡诫誣诬誤误誥诰誦诵誨诲說说説说誰谁課课誶谇誹诽誼谊誾訚調调諂谄諄谆談谈諉诿請请諍诤諏诹諑诼諒谅論论諗谂諛谀諜谍諝谞諞谝諡谥諢诨諤谔諦谛諧谐諫谏諭谕諮咨諱讳諳谙諶谌諷讽諸诸諺谚諼谖諾诺謀谋謁谒謂谓謄誊謅诌謊谎謌歌謎谜謐谧謔谑謖谡謗谤謙谦謚谥講讲謝谢謠谣謡谣謨谟謫谪謬谬謭谫謳讴謹谨謾谩譁哗證证譌讹譎谲譏讥譔撰譖谮識识譙谯譚谭譜谱譟噪譫谵譭毁譯译議议譴谴護护譸诪譽誉譾谫讀读讁谪讅谉變变讋詟讎雠讐雠讒谗讓让讕谰讖谶讚赞讜谠讞谳讬托谘咨豈岂豎竖豐丰豓艳豔艳豬猪豶豮貍狸貓猫貛獾貝贝貞贞貟贠負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貰贳貲赀貳贰貴贵貶贬買买貸贷貺贶費费貼贴貽贻貿贸賀贺賁贲賂赂賃赁賄贿賅赅資资賈贾賉恤賊贼賑赈賒赊賓宾賕赇賙赒賚赉賛赞賜赐賞赏賠赔賡赓賢贤賣卖賤贱賦赋賧赕質质賫赍賬账賭赌賴赖賵赗賷赍賺赚賻赙購购賽赛賾赜贄贽贅赘贇赟贈赠贊赞贋赝贍赡贏赢贐赆贓赃贔赑贖赎贗赝贛赣贜赃赬赪趂趁趕赶趙赵趨趋趲趱跡迹跥跺踁胫踐践踫碰踰逾踴踊蹌跄蹏蹄蹕跸蹟迹蹠跖蹣蹒蹤踪蹧糟蹵蹴蹺跷躂跶躉趸躊踌躋跻躍跃躑踯躒跞躓踬躕蹰躚跹躡蹑躥蹿躦躜躪躏躭耽躳躬躶裸軀躯車车軋轧軌轨軍军軑轪軒轩軔轫軛轭軟软軤轷軫轸軲轱軸轴軹轵軺轺軻轲軼轶軾轼較较輅辂輇辁輈辀載载輊轾輒辄輓挽輔辅輕轻輙辄輛辆輜辎輝辉輞辋輟辍輥辊輦辇輩辈輪轮輬辌輭软輯辑輳辏輸输輻辐輼辒輾辗輿舆轀辒轂毂轄辖轅辕轆辘轉转轍辙轎轿轔辚轟轰轡辔轢轹轤轳辠罪辢辣辤辞辦办辭辞辮辫辯辩農农辳农迴回迻移逈迥逕迳這这連连逥回逩奔逬迸週周進进遉侦遊游運运過过達达違违遙遥遜逊遞递遠远遡溯適适遯遁遲迟遶绕遷迁選选遺遗遼辽邁迈還还邇迩邊边邏逻邐逦郟郏郵邮鄆郓鄉乡鄒邹鄔邬鄖郧鄧邓鄭郑鄰邻鄲郸鄴邺鄶郐鄺邝酇酂酈郦酖鸩酧酬醃腌醆盏醕醇醖酝醜丑醞酝醟蒏醣糖醫医醬酱醯酰醱酦醻酬醼宴釀酿釁衅釃酾釅酽釋释釐厘釒钅釓钆釔钇釕钌釗钊釘钉釙钋針针釣钓釤钐釦扣釧钏釩钒釬焊釵钗釷钍釹钕釺钎鈀钯鈁钫鈃钘鈄钭鈅钥鈈钚鈉钠鈍钝鈎钩鈐钤鈑钣鈒钑鈔钞鈕钮鈞钧鈡钟鈣钙鈥钬鈦钛鈧钪鈮铌鈰铈鈳钶鈴铃鈷钴鈸钹鈹铍鈺钰鈽钚鈾铀鈿钿鉀钾鉄铁鉅巨鉆钻鉈铊鉉铉鉋铇鉍铋鉑铂鉕钷鉗钳鉚铆鉛铅鉞钺鉢钵鉤钩鉦钲鉨鿭鉬钼鉭钽鉲锎鉳锫鉶铏鉸铰鉺铒鉻铬鉿铪銀银銃铳銅铜銍铚銑铣銓铨銖铢銘铭銚铫銛铦銜衔銠铑銣铷銥铱銦铟銨铵銩铥銪铕銫铯銬铐銱铞銲焊銳锐銷销銹锈銻锑銼锉鋁铝鋂镅鋃锒鋅锌鋇钡鋌铤鋏铗鋒锋鋙铻鋝锊鋟锓鋣铘鋤锄鋥锃鋦锔鋨锇鋩铓鋪铺鋭锐鋮铖鋯锆鋰锂鋱铽鋶锍鋸锯鋼钢錁锞錄录錆锖錇锫錈锩錏铔錐锥錒锕錕锟錘锤錙锱錚铮錛锛錟锬錠锭錡锜錢钱錦锦錨锚錩锠錫锡錮锢錯错録录錳锰錶表錸铼錼镎鍀锝鍁锨鍃锪鍅钫鍆钔鍇锴鍈锳鍊炼鍋锅鍍镀鍔锷鍘铡鍚钖鍛锻鍠锽鍤锸鍥锲鍩锘鍫锹鍬锹鍰锾鍳鉴鍵键鍶锶鍺锗鍼针鍾钟鎂镁鎄锿鎇镅鎊镑鎌镰鎔镕鎖锁鎗枪鎘镉鎚锤鎛镈鎝锝鎡镃鎢钨鎣蓥鎦镏鎧铠鎩铩鎪锼鎬镐鎭镇鎮镇鎰镒鎲镋鎳镍鎵镓鎶鿔鎸镌鎻锁鎿镎鏃镞鏇旋鏈链鏌镆鏍镙鏐镠鏑镝鏗铿鏘锵鏜镗鏝镘鏞镛鏟铲鏡镜鏢镖鏤镂鏨錾鏰镚鏵铧鏷镤鏹镪鏽锈鐃铙鐋铴鐐镣鐒铹鐓镦鐔镡鐘钟鐙镫鐝镢鐠镨鐦锎鐧锏鐨镄鐫镌鐮镰鐲镯鐳镭鐵铁鐶镮鐸铎鐺铛鐿镱鑀锿鑄铸鑈鿭鑊镬鑌镔鑑鉴鑒鉴鑔镲鑕锧鑚钻鑛矿鑞镴鑠铄鑣镳鑤刨鑥镥鑭镧鑰钥鑱镵鑲镶鑵罐鑷镊鑹镩鑼锣鑽钻鑾銮鑿凿钁镢钂镋钜巨锺钟镟旋長长門门閂闩閃闪閆闫閈闬閉闭開开閌闶閎闳閏闰閑闲閒闲間间閔闵閘闸閙闹閡阂閣阁閤合閥阀閧哄閨闺閩闽閫阃閬阆閭闾閱阅閲阅閶阊閹阉閻阎閼阏閽阍閾阈閿阌闃阒闆板闇暗闈闱闊阔闋阕闌阑闍阇闐阗闒阘闓闿闔阖闕阙闖闯闚窥關关闞阚闠阓闡阐闢辟闤阛闥闼阨厄阬坑陗峭陘陉陜陕陝陕陞升陣阵陰阴陳陈陸陆陻堙陽阳陿狭隂阴隄堤隉陧隊队階阶隕陨隖坞際际隣邻隨随險险隯陦隱隐隴陇隷隶隸隶隻只雋隽雖虽雙双雛雏雜杂雞鸡離离難难雲云電电霑沾霢霡霧雾霽霁靂雳靄霭靆叇靈灵靉叆靚靓靜静靝靔靦腼靨靥靭韧靱韧鞀鼗鞏巩鞝绱鞦秋鞵鞋鞽鞒韁缰韃鞑韆千韈袜韉鞯韋韦韌韧韍韨韓韩韙韪韜韬韝鞲韞韫韤袜韮韭韻韵響响頁页頂顶頃顷項项順顺頇顸須须頊顼頌颂頎颀頏颃預预頑顽頒颁頓顿頗颇領领頜颌頟额頡颉頤颐頦颏頭头頮颒頰颊頲颋頴颕頷颔頸颈頹颓頻频頼赖頽颓顆颗顇悴顋腮題题額额顎颚顏颜顒颙顓颛顔颜願愿顙颡顛颠類类顢颟顥颢顦憔顧顾顫颤顬颥顯显顰颦顱颅顳颞顴颧風风颭飐颮飑颯飒颱台颳刮颶飓颸飔颺飏颻飖颼飕飀飗飃飘飄飘飆飙飈飚飛飞飜翻飠饣飢饥飣饤飤饲飥饦飩饨飪饪飫饫飭饬飯饭飱飧飲饮飴饴飼饲飽饱飾饰飿饳餁饪餃饺餄饸餅饼餈糍餉饷養养餌饵餎饹餏饻餑饽餒馁餓饿餕馂餖饾餘余餚肴餛馄餜馃餞饯餡馅館馆餬糊餱糇餳饧餵喂餶馉餷馇餹糖餺馎餻糕餼饩餽馈餾馏餿馊饁馌饃馍饅馒饈馐饉馑饊馓饋馈饌馔饍膳饑饥饒饶饗飨饜餍饝馍饞馋饢馕馀余馬马馭驭馮冯馱驮馳驰馴驯馹驲駁驳駈驱駐驻駑驽駒驹駔驵駕驾駘骀駙驸駛驶駝驼駟驷駡骂駢骈駭骇駰骃駱骆駸骎駿骏騁骋騂骍騅骓騌骔騍骒騎骑騏骐騐验騖骛騙骗騣鬃騤骙騫骞騭骘騮骝騰腾騶驺騷骚騸骟騾骡驀蓦驁骜驂骖驃骠驄骢驅驱驊骅驌骕驍骁驏骣驕骄驗验驘骡驚惊驛驿驟骤驢驴驤骧驥骥驦骦驪骊驫骉骯肮骽腿骾鲠髈膀髏髅髒脏體体髕髌髖髋髥髯髮发鬀剃鬆松鬉鬃鬍胡鬚须鬢鬓鬥斗鬦斗鬧闹鬨哄鬩阋鬪斗鬮阄鬰郁鬱郁鬹鬶魎魉魘魇魚鱼魛鱽魢鱾魨鲀魯鲁魴鲂魷鱿魺鲄鮁鲅鮃鲆鮊鲌鮋鲉鮍鲏鮎鲇鮐鲐鮑鲍鮒鲋鮓鲊鮚鲒鮜鲘鮝鲞鮞鲕鮦鲖鮪鲔鮫鲛鮭鲑鮮鲜鮳鲓鮶鲪鮺鲝鯀鲧鯁鲠鯇鲩鯉鲤鯊鲨鯒鲬鯔鲻鯕鲯鯖鲭鯗鲞鯛鲷鯝鲴鯡鲱鯢鲵鯤鲲鯧鲳鯨鲸鯪鲮鯫鲰鯰鲶鯴鲺鯷鳀鯽鲫鯿鳊鰁鳈鰂鲗鰃鳂鰈鲽鰉鳇鰍鳅鰏鲾鰐鳄鰒鳆鰓鳃鰛鳁鰜鳒鰟鳑鰠鳋鰣鲥鰥鳏鰨鳎鰩鳐鰭鳍鰮鳁鰱鲢鰲鳌鰳鳓鰵鳘鰷鲦鰹鲣鰺鲹鰻鳗鰼鳛鰾鳔鱂鳉鱅鳙鱈鳕鱉鳖鱒鳟鱔鳝鱖鳜鱗鳞鱘鲟鱝鲼鱟鲎鱠鲙鱣鳣鱤鳡鱧鳢鱨鲿鱭鲚鱯鳠鱷鳄鱸鲈鱺鲡鳥鸟鳧凫鳩鸠鳬凫鳲鸤鳳凤鳴鸣鳶鸢鴆鸩鴇鸨鴈雁鴉鸦鴒鸰鴕鸵鴛鸳鴝鸲鴞鸮鴟鸱鴣鸪鴦鸯鴨鸭鴯鸸鴰鸹鴴鸻鴻鸿鴿鸽鵂鸺鵃鸼鵐鹀鵑鹃鵒鹆鵓鹁鵜鹈鵝鹅鵞鹅鵠鹄鵡鹉鵪鹌鵬鹏鵮鹐鵯鹎鵰雕鵲鹊鵶鸦鵷鹓鵾鹍鶇鸫鶉鹑鶊鹒鶓鹋鶖鹙鶘鹕鶚鹗鶡鹖鶥鹛鶩鹜鶬鸧鶯莺鶲鹟鶴鹤鶹鹠鶺鹡鶻鹘鶼鹣鶿鹚鷀鹚鷁鹢鷂鹞鷄鸡鷊鹝鷓鹧鷖鹥鷗鸥鷙鸷鷚鹨鷥鸶鷦鹪鷫鹔鷯鹩鷰燕鷲鹫鷳鹇鷴鹇鷸鹬鷹鹰鷺鹭鷽鸴鸇鹯鸌鹱鸎莺鸏鹲鸕鸬鸘鹴鸚鹦鸛鹳鸝鹂鸞鸾鹵卤鹹咸鹺鹾鹻碱鹼碱鹽盐麗丽麥麦麩麸麪面麫面麯曲麴曲麵面麹曲麺面麼么麽么黃黄黌黉點点黨党黲黪黴霉黶黡黷黩黽黾黿鼋鼂鼌鼃蛙鼇鳌鼈鳖鼉鼍鼕冬鼴鼹齊齐齋斋齎赍齏齑齒齿齔龀齕龁齗龂齙龅齜龇齟龃齠龆齡龄齣出齦龈齧啮齪龊齬龉齲龋齶腭齷龌龍龙龎厐龐庞龔龚龕龛龜龟鿓鿒";
  const TRAD = new Map();
  for (let i = 0; i + 1 < TRAD_PAIRS.length; i += 2) TRAD.set(TRAD_PAIRS[i], TRAD_PAIRS[i + 1]);

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const round3 = (v) => Math.round(v * 1000) / 1000;

  /* ------------------------------ 文本归一化 ------------------------------ */
  const FILLER = { 喇: '啦', 拉: '啦', 蠟: '啦', 蜡: '啦', 那: '啦', 呐: '啦', 哪: '啦', 拉: '啦', 啦: '啦', 啊: '啊', 呀: '呀', 哇: '呀', 哇: '呀', 嘿: '嘿', 哈: '哈', 哦: '哦', 喔: '哦', 嗯: '嗯', 唉: '哎', 哎: '哎', 耶: '耶', 哟: '哟', 嗨: '嗨', 唷: '哟', 呦: '哟' };
  function tradToSimp(s) {
    let out = '';
    const str = String(s == null ? '' : s);
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      out += TRAD.get(ch) || ch;
    }
    return out;
  }
  function norm(s) {
    let t = String(s == null ? '' : s);
    t = t.replace(/<[^>]+>/g, '');
    t = tradToSimp(t);
    t = t.toLowerCase();
    // whisper 识别中文衬词时常用拉丁拼写（"La la la" / "Na na" / "Ah"），统一还原为中文语气词
    t = t.replace(/\b(?:la|na|ah|da|dum|doo)\b/g, '啦').replace(/\bl(?:a){2,}\b/g, (m) => '啦'.repeat(Math.floor(m.length / 2)));
    let out = '';
    for (const ch of t) {
      if (/[\u4e00-\u9fff]/.test(ch)) out += FILLER[ch] || ch;
      else if (/[a-z0-9]/.test(ch)) out += ch;
    }
    return out;
  }
  function bigrams(s) {
    const set = new Set();
    if (!s) return set;
    if (s.length === 1) { set.add(s); return set; }
    for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
    return set;
  }
  function sim(a, b) {
    const na = norm(a), nb = norm(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const A = bigrams(na), B = bigrams(nb);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return (2 * inter) / (A.size + B.size);
  }

  /* ------------------------------ 过滤规则 ------------------------------ */
  const CREDIT_LINE = /^\s*[\[(（【]?\s*(作词|作詞|作曲|编曲|編曲|填词|填詞|词|詞|曲|演唱|原唱|制作人?|製作人?|制作|監製|监制|混音|录音|錄音|母带|母帶|出品|发行|發行|和声|和聲|吉他|贝斯|貝斯|钢琴|鋼琴|配唱|策划|統籌|统筹|OP|SP|ISRC|LRC|制作团队)\s*[:：]?/i;
  const CREDIT_WORDS = /(作词|作詞|作曲|编曲|編曲|制作人|製作人|混音|母带|母帶|录音师|錄音師|出品人|监制|監製|发行公司|配唱制作|和声编写|词曲|詞曲|编曲人)/;
  // 制作信息里的「角色：名单」行（含中英双语制作名单，如「弦乐监制 String Producer：…」「企划：…」）
  const CREDIT_ROLE = /(作词|作曲|编曲|填词|制作人?|监制|混音|录音|母带|出品|发行|和声|吉他|贝斯|钢琴|配唱|策划|统筹|企划|宣发|营销|品牌|封面|总监|技术支持|摄影|美术|设计|乐器|小提琴|中提琴|大提琴|弦乐|鼓手|工程师|录音室|工作室|助理|Producer|Engineer|Studio|Mixing|Mastering|Arrangement|Composer|Lyricist|Violin|Cello|Viola|Guitar|Bass|Piano|Drums|Vocals?|Marketing|Planning|Design|Cover|Support|Label|Publisher|Recording|Executive)/i;
  const CREDIT_KV = /^\s*[\[(（【]?\s*([^:：]{1,48})[:：]/;
  const JUNK_RE = /(music|音樂|音乐|词曲|詞曲|编曲|編曲|zither|harp|訂閱|订阅|字幕|校对|校對|thanks|thank|点赞|點讚|转发|轉發|打赏|赞赏|頻道|频道|amara|謝謝觀看|谢谢观看|感谢观看|感謝觀看|請不吝|请不吝)/i;
  const BRACKET_ONLY = /^\s*[\(\[（【].*[\)\]）】]\s*$/;

  function isCreditLine(text) {
    const t = tradToSimp(String(text || '')).trim();
    if (!t) return true;
    if (CREDIT_LINE.test(t)) return true;
    if (t.length <= 28 && CREDIT_WORDS.test(t) && !/[啦吗呢吧啊呀哦]/.test(t)) return true;
    const kv = CREDIT_KV.exec(t);
    if (kv && CREDIT_ROLE.test(kv[1])) return true;
    return false;
  }

  /** 清洗内嵌歌词：去空行 / credits / 歌名-歌手行；保留原文本 */
  function cleanEmbedded(rawLines, tags) {
    const title = norm(tags && tags.title || ''), artist = norm(tags && tags.artist || '');
    const out = [], removed = [];
    for (const l of rawLines || []) {
      const t = String(l.text == null ? '' : l.text).trim();
      if (!t) { removed.push({ text: t, reason: 'empty' }); continue; }
      const tt = tradToSimp(t);
      if (isCreditLine(tt)) { removed.push({ text: t, reason: 'credit' }); continue; }
      if (/\s[-–—]\s/.test(t)) {
        const parts = t.split(/\s[-–—]\s/).map(norm);
        if ((title && parts.some((p) => p === title || (artist && p === artist))) || (parts.length === 2 && parts[0].length <= 20 && parts[1].length <= 20 && /^(歌名|歌曲|title)?$/i.test('') && (title || artist))) {
          removed.push({ text: t, reason: 'title-artist' }); continue;
        }
      }
      if (BRACKET_ONLY.test(t) && JUNK_RE.test(tt)) { removed.push({ text: t, reason: 'junk' }); continue; }
      if (/^[\s\p{P}\p{S}]*$/u.test(t)) { removed.push({ text: t, reason: 'punct' }); continue; }
      out.push({ ...l, text: t, trans: l.trans || '', start: l.start != null && isFinite(l.start) ? +l.start : null, end: l.end != null && isFinite(l.end) ? +l.end : null });
    }
    return { lines: out, removed };
  }

  /** 清洗 ASR 片段：繁转简、去 credits/幻觉、过滤超长低信息段 */
  function cleanAsr(rawLines, tags) {
    const list = [];
    for (const l of rawLines || []) {
      let text = tradToSimp(String(l.text == null ? '' : l.text)).replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const s = +l.start || 0, e = +l.end || s;
      const dur = Math.max(0, e - s);
      const nt = norm(text);
      if (!nt) continue;
      const asciiLetters = (text.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
      if (!asciiLetters) continue;
      const fillerOnly = /^[啦啊呀哦嗯嘿哈哇哟耶嗨]+$/.test(nt);
      if (BRACKET_ONLY.test(text) && !fillerOnly && (JUNK_RE.test(text) || text.length <= 16)) continue;
      if (isCreditLine(text)) continue;
      if (nt.length <= 16 && JUNK_RE.test(text)) continue;
      // 低信息长幻觉：七个字占 12 秒以上（如 prompt 回声「20岁的某一天」占 0–24s）；叠句衬词（啦/啊）除外
      if (!fillerOnly && nt.length <= 12 && dur >= 12) continue;
      if (!fillerOnly && dur > 25 && nt.length <= 20) continue;
      const item = { start: Math.max(0, s), end: Math.max(s, e), text };
      if (Array.isArray(l.tokens) && l.tokens.length) {
        item.tokens = l.tokens;
        if (l.tokenStart != null && isFinite(l.tokenStart)) item.tokenStart = Math.max(0, +l.tokenStart);
        if (l.tokenEnd != null && isFinite(l.tokenEnd)) item.tokenEnd = Math.max(0, +l.tokenEnd);
      }
      list.push(item);
    }
    list.sort((a, b) => a.start - b.start || a.end - b.end);
    // 连续重复：前一条时长异常大、后一条正常 → 前一条是幻觉
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const cur = list[i], nxt = list[i + 1];
      if (nxt && norm(cur.text) === norm(nxt.text)) {
        const d1 = cur.end - cur.start, d2 = nxt.end - nxt.start;
        if (d1 > 8 && d1 > d2 * 2.5) continue;
      }
      out.push(cur);
    }
    return { lines: out, rawCount: (rawLines || []).length };
  }

  /* ------------------------------ DP 文本匹配 ------------------------------ */
  function dpMatch(embed, asr, threshold) {
    const th = threshold == null ? 0.3 : threshold;
    const n = embed.length, m = asr.length;
    const pairs = [];
    if (!n || !m) return pairs;
    const W = m + 1;
    const score = new Float32Array((n + 1) * W);
    const bt = new Int8Array((n + 1) * W);
    const sims = new Float32Array(n * m);
    for (let i = 1; i <= n; i++) {
      for (let k = 1; k <= m; k++) {
        const s = sim(embed[i - 1].text, asr[k - 1].text);
        sims[(i - 1) * m + (k - 1)] = s;
        const idx = i * W + k;
        const diag = score[(i - 1) * W + (k - 1)] + (s >= th ? s * 2 - 0.25 : -1.5);
        const up = score[(i - 1) * W + k];
        const left = score[i * W + k - 1];
        if (up >= diag && up >= left) { score[idx] = up; bt[idx] = 2; }
        else if (left >= diag) { score[idx] = left; bt[idx] = 3; }
        else { score[idx] = diag; bt[idx] = 1; }
      }
    }
    let i = n, k = m;
    const rev = [];
    while (i > 0 && k > 0) {
      const d = bt[i * W + k];
      if (d === 1) {
        const s = sims[(i - 1) * m + (k - 1)];
        if (s >= th) rev.push({ i: i - 1, k: k - 1, s });
        i--; k--;
      } else if (d === 2) i--;
      else k--;
    }
    rev.reverse();
    return rev;
  }

  /** 未匹配歌词的连续段 → 间隙（可用相邻已匹配 ASR 时间界定并局部补识别） */
  function findGaps(embed, asr, pairs, duration) {
    const matched = new Set(pairs.map((p) => p.i));
    const gaps = [];
    let i = 0;
    while (i < embed.length) {
      if (matched.has(i)) { i++; continue; }
      let j = i;
      while (j + 1 < embed.length && !matched.has(j + 1)) j++;
      let prev = null, next = null;
      for (const p of pairs) { if (p.i < i) prev = p; if (p.i > j && !next) next = p; }
      if (prev || next) {
        let from = prev ? Math.max(0, (asr[prev.k].end || asr[prev.k].start + 2) - 0.15) : 0;
        let to = next ? Math.min(duration, asr[next.k].start + 0.15) : duration;
        if (to - from >= 3.5) {
          // 超长间隙只截取最靠近相邻锚点的 75 秒窗口
          if (to - from > 80) {
            if (!prev && next) from = Math.max(from, to - 75);
            else if (prev && !next) to = Math.min(to, from + 75);
            else if (to - from > 150) { i = j + 1; continue; }
          }
          gaps.push({ index: gaps.length, lineIdxs: Array.from({ length: j - i + 1 }, (_, q) => i + q), from, to });
        }
      }
      i = j + 1;
    }
    return gaps;
  }

  /* ------------------------------ 音频特征（STFT） ------------------------------ */
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wRe = Math.cos(ang), wIm = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let curRe = 1, curIm = 0;
        for (let j = 0; j < len >> 1; j++) {
          const a = i + j, b = a + (len >> 1);
          const uRe = re[a], uIm = im[a];
          const vRe = re[b] * curRe - im[b] * curIm;
          const vIm = re[b] * curIm + im[b] * curRe;
          re[a] = uRe + vRe; im[a] = uIm + vIm;
          re[b] = uRe - vRe; im[b] = uIm - vIm;
          const nRe = curRe * wRe - curIm * wIm;
          curIm = curRe * wIm + curIm * wRe;
          curRe = nRe;
        }
      }
    }
  }
  function percentile(arr, p) {
    const n = arr.length;
    if (!n) return 0;
    const a = Array.prototype.slice.call(arr).sort((x, y) => x - y);
    const pos = (n - 1) * p;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    if (lo === hi) return a[lo];
    return a[lo] + (a[hi] - a[lo]) * (pos - lo);
  }
  function boxSmooth(arr, k) {
    const n = arr.length, out = new Float32Array(n);
    if (!n) return out;
    const half = Math.floor(k / 2);
    let sum = 0, cnt = 0;
    for (let i = -half; i <= half; i++) if (i >= 0 && i < n) { sum += arr[i]; cnt++; }
    for (let i = 0; i < n; i++) {
      out[i] = sum / Math.max(1, cnt);
      const add = i + half + 1, rem = i - half;
      if (add < n) { sum += arr[add]; cnt++; }
      if (rem >= 0) { sum -= arr[rem]; cnt--; }
    }
    return out;
  }

  /** 对 AudioBuffer（或同结构对象）计算 16k 单声道人声 onset 包络 + 人声频带能量 */
  function analyzeBuffer(buf) {
    const N = 1024, HOP = 256, SR = 16000;
    let mono;
    if (buf.numberOfChannels === 1) mono = new Float32Array(buf.getChannelData(0));
    else mono = MS.wav.mixDown(buf);
    if (buf.sampleRate !== SR) mono = MS.wav.resample(mono, buf.sampleRate, SR);
    else if (!(mono instanceof Float32Array)) mono = new Float32Array(mono);
    const duration = buf.duration || (mono.length / SR);
    const frames = Math.max(0, Math.floor((mono.length - N) / HOP) + 1);
    const hann = new Float32Array(N);
    for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    const binLo = Math.ceil((300 * N) / SR), binHi = Math.min(N / 2, Math.floor((3500 * N) / SR));
    const nb = Math.max(1, binHi - binLo + 1);
    const re = new Float32Array(N), im = new Float32Array(N);
    const prevLog = new Float32Array(nb);
    const rawFlux = new Float32Array(Math.max(0, frames - 1));
    const bandRaw = new Float32Array(frames);
    if (!frames || mono.length < N) {
      return { duration, sampleRate: SR, hopSec: HOP / SR, envT0: (HOP + N / 2) / SR, bandT0: (N / 2) / SR, env: new Float32Array(0), band: new Float32Array(0), mono };
    }
    const mags = new Float32Array(nb);
    const logv = new Float32Array(nb);
    let prevFlu = null;
    for (let f = 0; f < frames; f++) {
      const off = f * HOP;
      for (let i = 0; i < N; i++) { re[i] = mono[off + i] * hann[i]; im[i] = 0; }
      fft(re, im);
      let e2 = 0;
      for (let b = 0; b < nb; b++) {
        const k = binLo + b;
        const m = (Math.sqrt(re[k] * re[k] + im[k] * im[k]) * 2) / N;
        mags[b] = m;
        e2 += m * m;
        logv[b] = Math.log1p(50 * m);
      }
      bandRaw[f] = Math.sqrt(e2 / nb);
      if (f > 0) {
        let flux = 0;
        for (let b = 0; b < nb; b++) {
          const dv = logv[b] - prevLog[b];
          if (dv > 0) flux += dv;
        }
        rawFlux[f - 1] = flux / nb;
      }
      prevLog.set(logv);
    }
    const p95 = percentile(rawFlux, 0.95) || 1e-9;
    for (let i = 0; i < rawFlux.length; i++) rawFlux[i] = rawFlux[i] / p95;
    const env = boxSmooth(rawFlux, 3);
    const band = boxSmooth(bandRaw, 3);
    return { duration, sampleRate: SR, hopSec: HOP / SR, envT0: (HOP + N / 2) / SR, bandT0: (N / 2) / SR, env, band, mono };
  }

  function frameIdx(feat, t, isBand) {
    const t0 = isBand ? feat.bandT0 : feat.envT0;
    return Math.round((t - t0) / feat.hopSec);
  }

  /** 起音吸附：在 [base-lo, base+hi] 内找最强正向通量峰群中离 base 最近的强峰 */
  function snapStart(feat, base, wide, opts) {
    if (!feat || !feat.env || !feat.env.length) return { t: base, snapped: false, shift: 0 };
    if (opts && opts.snap === false) return { t: base, snapped: false, shift: 0 };
    const hw = (opts && opts.snapHalf != null && isFinite(opts.snapHalf)) ? Math.max(0.12, +opts.snapHalf) : null;
    const lo = hw != null ? -hw : (wide ? -0.9 : -0.55);
    const hi = hw != null ? hw : (wide ? 1.65 : 1.25);
    const env = feat.env, tt0 = feat.envT0, hop = feat.hopSec;
    const i0 = Math.max(0, Math.round((base + lo - tt0) / hop));
    const i1 = Math.min(env.length - 1, Math.round((base + hi - tt0) / hop));
    if (i1 <= i0) return { t: base, snapped: false, shift: 0 };
    let mx = 0;
    for (let p = i0; p <= i1; p++) if (env[p] > mx) mx = env[p];
    if (mx < 0.45) return { t: base, snapped: false, shift: 0 };
    const floor = Math.max(0.5, mx * 0.58);
    let best = -1, bestDist = 1e9;
    for (let p = i0; p <= i1; p++) {
      const v = env[p];
      if (v < floor) continue;
      if (p > 0 && env[p - 1] > v) continue;
      if (p < env.length - 1 && env[p + 1] > v) continue;
      const t = tt0 + p * hop;
      const d = Math.abs(t - base);
      if (d < bestDist) { bestDist = d; best = p; }
    }
    if (best < 0 || bestDist > (wide ? hi : hi) + 0.001) return { t: base, snapped: false, shift: 0 };
    const t = Math.max(0, tt0 + best * hop);
    return { t, snapped: true, shift: t - base };
  }

  /**
   * 行尾：从后往前找「最后一段仍达到人声活跃阈值」的位置，再留出少量尾音。
   * - 旧版从行首往后找第一个能量低谷，遇到「分句换气 / 叠句间停顿」就会提前截断；
   *   现在反向定位尾音，行尾不会再被句内停顿误判。
   * - 最短行长按字数放大，ASR 段尾只作为兜底提示，不再限制能量扫描上界。
   * - 叠句（啦/啊 等单字反复）直接保持到下一行前。
   */
  function refineEnd(feat, start, nextStart, o) {
    const opts = o || {};
    const dur = opts.dur != null ? opts.dur : (feat ? feat.duration : start + 4);
    const textLen = opts.textLen || 6;
    const clauses = Math.max(1, parseInt(opts.clauses, 10) || 1);
    const minLen = clamp(textLen * 0.15 + 0.35, 0.6, 2.2);
    const maxDur = clamp(textLen * 0.6 + 3.2, 3.5, 14);
    const hint = (opts.asrEndHint != null && isFinite(opts.asrEndHint)) ? +opts.asrEndHint : null;
    let hintCap = null, hintFallback = null;
    if (hint != null && hint >= start + 0.4 && hint - start <= maxDur) {
      hintCap = hint + clamp(0.35 + textLen * 0.03, 0.35, 0.85);
      hintFallback = Math.max(start + minLen * 0.7, Math.min(hintCap, hint + 0.18));
    }
    // 能量扫描上界：下一行前；ASR 行尾提示在合理行长内时封顶，避免把间奏/下一段伴奏当成人声
    let upper;
    if (nextStart != null) {
      upper = Math.max(start + 0.25, nextStart - 0.06);
      if (hintCap != null && hintCap < upper) upper = Math.max(start + 0.25, hintCap);
    } else if (hintCap != null) {
      upper = Math.min(Math.max(start + 0.4, dur - 0.04), Math.max(start + minLen, hintCap));
    } else {
      upper = Math.min(Math.max(start + 0.4, dur - 0.04), start + clamp(textLen * 0.32 + 1.6, 2.2, 7.5));
    }
    let fallback;
    if (nextStart != null) {
      fallback = Math.max(start + 0.4, nextStart - 0.06);
      if (hintFallback != null && hintFallback < fallback) fallback = Math.max(start + 0.4, hintFallback);
    } else fallback = upper;
    // 叠句（如「啦 啦啦啦…」跨十几秒的副歌）：唱段之间有多次 1s 左右换气，能量低谷不可靠，直接保持到下一行
    if (opts.holdLong && nextStart != null) return Math.max(start + minLen, nextStart - 0.06);
    if (!feat || !feat.band || !feat.band.length) return fallback;
    const gapLen = upper - start;
    const loT = start + Math.min(minLen, Math.max(0.45, gapLen * 0.5));
    const hiT = Math.min(upper - 0.04, start + maxDur + 1.5);
    if (hiT - loT < 0.25) return Math.max(start + 0.12, nextStart != null ? Math.min(nextStart - 0.06, upper) : Math.min(upper, start + minLen));
    const lo = Math.max(0, frameIdx(feat, loT, true));
    const hi = Math.min(feat.band.length - 1, frameIdx(feat, Math.min(upper, hiT + 0.25), true));
    if (hi - lo < 8) return fallback;
    const headEnd = Math.min(upper, start + clamp(textLen * 0.28 + 0.8, 1.2, 3.6));
    const hLo = Math.max(0, frameIdx(feat, start + 0.05, true));
    const hHi = Math.min(feat.band.length - 1, Math.max(hLo + 1, frameIdx(feat, headEnd, true)));
    const head = feat.band.subarray(hLo, Math.min(feat.band.length, hHi + 1));
    const seg = feat.band.subarray(lo, hi + 1);
    const active = percentile(head, 0.8);
    const floor = percentile(seg, 0.12);
    if (active < 1e-5) return Math.max(start + minLen, Math.min(upper, start + minLen + 0.05));
    const hop = feat.hopSec || 0.016;
    const sm = boxSmooth(feat.band, 5);
    if (clauses <= 1) {
      // 单分句：从前往后找「持续低谷且之后没有明显人声回落」的第一个位置；
      // 短暂换气后马上又唱起来（强能量回归）则跳过，避免句内停顿被当行尾。
      const th = Math.max(floor * 2.0, active * 0.22, 1e-7);
      const needFrames = Math.max(16, Math.round(0.42 / hop));
      const needRet = Math.max(16, Math.round(0.45 / hop));
      const retTh = Math.max(active * 0.6, th * 1.6);
      let run = 0;
      for (let q = lo; q <= hi; q++) {
        if (sm[q] < th) {
          run++;
          if (run >= needFrames) {
            const runStartQ = q - run + 1;
            // 只有「持续 0.45s 以上」的强能量才算人声回归；伴奏短鼓点不算
            let retRun = 0, returns = false;
            const seekEnd = Math.min(hi, q + Math.round(1.6 / hop));
            for (let z = q + 1; z <= seekEnd; z++) {
              if (sm[z] >= retTh) { retRun++; if (retRun >= needRet) { returns = true; break; } }
              else retRun = 0;
            }
            if (!returns) return clamp(feat.bandT0 + runStartQ * hop, start + 0.3, upper);
          }
        } else run = 0;
      }
      return fallback;
    }
    // 多分句（歌词含空格/标点）：中间允许长换气，从后往前找最后一段仍活跃的人声，收在尾音处
    const th = Math.max(active * 0.45, floor * 1.65, 1e-7);
    let last = -1;
    for (let q = lo; q <= hi; q++) {
      if (sm[q] >= th && ((q > 0 && sm[q - 1] >= th) || (q + 1 < sm.length && sm[q + 1] >= th))) last = q;
    }
    if (last < 0) return fallback;
    let cand = feat.bandT0 + last * hop + 0.05;
    if (hint != null && hint > cand && hint - cand <= 0.8 && hint <= upper) cand = hint;
    return clamp(cand, start + Math.min(minLen, Math.max(0.3, gapLen * 0.5)), upper);
  }

  /* ------------------------------ 内嵌时间一致性（Theil–Sen） ------------------------------ */
  function affineConsistency(embed, asr, pairs) {
    const xs = [], ys = [];
    for (const p of pairs) {
      const e = embed[p.i], a = asr[p.k];
      if (e && a && e.start != null && isFinite(e.start) && a.start != null) { xs.push(e.start); ys.push(a.start); }
    }
    const n = xs.length;
    if (n < 3) return { pairs: n, slope: 1, intercept: 0, mae: 0, consistent: false, weight: 0 };
    const slopes = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = xs[j] - xs[i];
      if (dx > 1) slopes.push((ys[j] - ys[i]) / dx);
    }
    if (!slopes.length) return { pairs: n, slope: 1, intercept: 0, mae: 0, consistent: false, weight: 0 };
    slopes.sort((a, b) => a - b);
    const slope = slopes[Math.floor(slopes.length / 2)];
    const offs = ys.map((y, i) => y - slope * xs[i]).sort((a, b) => a - b);
    const intercept = offs[Math.floor(offs.length / 2)];
    const res = ys.map((y, i) => Math.abs(y - (slope * xs[i] + intercept))).sort((a, b) => a - b);
    const mae = res[Math.floor(res.length / 2)];
    const consistent = mae <= 1.0 && slope >= 0.5 && slope <= 1.6 && Math.abs(intercept) <= 15;
    const k = consistent ? clamp((1.35 - mae) / 0.85, 0, 1) : 0;
    return { pairs: n, slope, intercept, mae, consistent, consistency: k };
  }

  /* ------------------------------ 对齐核心 ------------------------------ */
  function normalizeOpts(o) {
    const d = o || {};
    return {
      embeddedWeight: d.embeddedWeight == null ? 0.45 : clamp(+d.embeddedWeight || 0, 0, 1),
      snap: d.snap !== false,
      reAsr: d.reAsr !== false,
      maxLocalGaps: d.maxLocalGaps == null ? 6 : Math.max(0, Math.min(8, parseInt(d.maxLocalGaps, 10) || 0)),
      maxMae: 1.0
    };
  }
  function estLineDur(text) {
    const n = norm(text).length || 5;
    return clamp(n * 0.28 + 1.0, 1.5, 6.0);
  }
  function clauseCount(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return 1;
    const parts = t.split(/[\s，,、。；;!?！？/|]+/).filter((s) => norm(s).length);
    return Math.max(1, parts.length);
  }

  /**
   * @param {Object} p { embedded, asr, local:[{gapIndex,segments}], gaps, feat, options, hasEmbedded }
   * 返回 { lines(纯时间/文本), map(每行来源), stats }
   */
  function alignCore(p) {
    const opts = normalizeOpts(p.options);
    const embed = p.embedded || [], asr = p.asr || [], feat = p.feat || null;
    const hasEmbedded = !!p.hasEmbedded;
    const dur = feat && feat.duration ? feat.duration : Math.max(0, ...asr.map((a) => a.end || 0), ...embed.map((e) => e.end || 0)) + 2;
    let pairs, gaps;
    if (hasEmbedded) {
      pairs = dpMatch(embed, asr, 0.3);
      gaps = findGaps(embed, asr, pairs, dur);
    } else {
      pairs = embed.map((_, i) => ({ i, k: i, s: 1 }));
      gaps = [];
    }
    // 局部补识别的匹配
    const localByE = new Map();
    const locGaps = p.gaps || gaps;
    for (const lr of p.local || []) {
      const g = locGaps.find((x) => x.index === lr.gapIndex);
      if (!g || !lr.segments || !lr.segments.length) continue;
      const subLines = g.lineIdxs.map((idx) => embed[idx]);
      const subPairs = dpMatch(subLines, lr.segments, 0.25);
      for (const sp of subPairs) {
        const idx = g.lineIdxs[sp.i];
        if (!localByE.has(idx)) localByE.set(idx, { seg: lr.segments[sp.k], segIndex: sp.k, sim: sp.s });
      }
    }
    const aff = affineConsistency(embed, asr, pairs);
    const effW = hasEmbedded ? opts.embeddedWeight * aff.consistency : 0;
    const pairByE = new Map(pairs.map((x) => [x.i, x]));

    const n = embed.length;
    const starts = new Float32Array(n);
    const bases = new Float32Array(n);
    const asrEndHints = new Array(n).fill(null);
    const maps = new Array(n);
    const anchors = []; // 已匹配（时间可靠）的行
    // ---- 第一遍：已匹配行（ASR / 局部 ASR）→ 融合内嵌权重 → onset 吸附 ----
    for (let i = 0; i < n; i++) {
      const e = embed[i];
      let seg = null, via = 'interp', simv = 0, fromLocal = false;
      if (pairByE.has(i)) {
        const pr = pairByE.get(i); seg = asr[pr.k]; simv = pr.s; via = 'asr';
      } else if (localByE.has(i)) {
        const lr = localByE.get(i); seg = lr.seg; simv = lr.sim; via = 'local'; fromLocal = true;
      }
      if (seg) {
        const esPred = (aff.consistent && e.start != null) ? (aff.slope * e.start + aff.intercept) : null;
        let t0 = esPred != null && effW > 0 ? (1 - effW) * seg.start + effW * esPred : seg.start;
        t0 = clamp(t0, 0, Math.max(0, dur - 0.25));
        bases[i] = t0;
        // 内嵌时间轴一致时收窄起音吸附窗口，避免被伴奏重音拉走，保留「内嵌权重」的融合结果
        const snapOpts = (aff.consistent && effW >= 0.15)
          ? { ...opts, snapHalf: clamp(0.32 + aff.mae * 0.5, 0.32, 0.55) }
          : opts;
        const sn = snapStart(feat, t0, fromLocal, snapOpts);
        starts[i] = clamp(sn.t, 0, Math.max(0, dur - 0.2));
        asrEndHints[i] = (seg.tokenEnd != null && isFinite(seg.tokenEnd)) ? seg.tokenEnd : (seg.end != null ? seg.end : null);
        maps[i] = { via, sim: Math.round(simv * 1000) / 1000, snapped: sn.snapped, shift: round3(sn.shift), base: round3(t0), embedTimeWeight: round3(effW) };
        anchors.push({ i, start: starts[i] });
      }
    }
    // ---- 第二遍：未匹配行 → 相邻锚点分段插值（一致时按内嵌时间比例）→ 宽窗吸附 ----
    anchors.sort((a, b) => a.i - b.i);
    function estimate(i) {
      const e = embed[i];
      let prev = null, next = null;
      for (const a of anchors) { if (a.i < i) prev = a; else if (a.i > i && !next) next = a; }
      if (prev && next) {
        const idxFrac = (i - prev.i) / (next.i - prev.i);
        let frac = idxFrac;
        if (aff.consistent && e.start != null && embed[prev.i].start != null && embed[next.i].start != null) {
          const de = embed[next.i].start - embed[prev.i].start;
          if (de > 0.2) frac = clamp((e.start - embed[prev.i].start) / de, 0, 1);
        }
        return prev.start + (next.start - prev.start) * frac;
      }
      if (prev) {
        if (aff.consistent && e.start != null && embed[prev.i].start != null) {
          return prev.start + Math.max(0, aff.slope * (e.start - embed[prev.i].start));
        }
        let t = prev.start + estLineDur(embed[prev.i].text) + 0.3;
        for (let k = prev.i + 1; k < i; k++) t += estLineDur(embed[k].text) + 0.15;
        return t;
      }
      if (next) {
        if (aff.consistent && e.start != null && embed[next.i].start != null) {
          return Math.max(0, next.start - Math.max(0, aff.slope * (embed[next.i].start - e.start)));
        }
        let t = next.start;
        for (let k = i; k < next.i; k++) t -= estLineDur(embed[k].text) + 0.15;
        return t;
      }
      if (e.start != null) return e.start;
      let t = 0;
      for (let k = 0; k < i; k++) t += estLineDur(embed[k].text) + 0.2;
      return t;
    }
    for (let i = 0; i < n; i++) {
      if (maps[i]) continue;
      const e = embed[i];
      let t0 = clamp(estimate(i), 0, Math.max(0, dur - 0.25));
      bases[i] = t0;
      const sn = snapStart(feat, t0, true, opts);
      starts[i] = clamp(sn.t, 0, Math.max(0, dur - 0.2));
      maps[i] = { via: 'interp', sim: 0, snapped: sn.snapped, shift: round3(sn.shift), base: round3(t0), embedTimeWeight: 0 };
    }
    // 单调性保护：避免吸附后行序交错
    for (let i = 1; i < n; i++) {
      if (starts[i] < starts[i - 1] + 0.12) starts[i] = Math.min(Math.max(0, dur - 0.2), starts[i - 1] + 0.12);
    }
    // ---- 第三遍：行尾 ----
    // 插值行（文本匹配未过阈值）若起始时刻恰好落在某条 ASR 片段上，仍可借用连续片段合并后的结束时间封顶行尾，
    // 避免把句尾伴奏/间奏误并进歌词行（例如识别文本有错字但时间位置明确的整句）。
    const looseEndHint = (i, st) => {
      if (!asr.length) return null;
      let cur = null, curEnd = -1;
      const maxEnd = st + clamp((embed[i].text || '').length * 0.6 + 3.2, 3.5, 14);
      for (const a of asr) {
        if (a.end == null || !isFinite(a.end)) continue;
        if (!cur) {
          if (a.start >= st - 0.8 && a.start <= st + 1.8) { cur = a; curEnd = a.end; }
        } else if (a.start >= cur.start && a.start <= curEnd + 1.0 && a.end > curEnd && a.start <= maxEnd) {
          curEnd = Math.max(curEnd, a.end);
        }
      }
      return cur ? curEnd : null;
    };
    const out = [];
    for (let i = 0; i < n; i++) {
      const e = embed[i];
      const st = round3(starts[i]);
      const nextSt = i + 1 < n ? starts[i + 1] : null;
      let hint = maps[i].via !== 'interp' ? asrEndHints[i] : null;
      if (maps[i].via === 'interp' || maps[i].via === 'local') {
        // 局部补识别/插值行：用整曲 ASR 中起始对齐的连续片段给出更保守的结束上界，
        // 当局部识别把句尾伴奏一起并进来（明显晚于整曲片段）时改用整曲上界。
        const lh = looseEndHint(i, st);
        if (lh != null && lh >= st + 0.7 && (hint == null || lh < hint - 0.5)) hint = lh;
      }
      const nt = norm(e.text);
      const cf = {};
      let cmx = 0;
      for (const ch of nt) { cf[ch] = (cf[ch] || 0) + 1; if (cf[ch] > cmx) cmx = cf[ch]; }
      const holdLong = nt.length >= 3 && cmx / nt.length >= 0.6; // 啦/啊 等单字叠句
      let en = refineEnd(feat, st, nextSt, { dur, textLen: nt.length, clauses: clauseCount(e.text), asrEndHint: hint, holdLong });
      en = round3(clamp(en, st + 0.15, Math.max(st + 0.2, dur)));
      if (nextSt != null && en > starts[i + 1] - 0.04) en = round3(Math.max(st + 0.12, starts[i + 1] - 0.04));
      const words = rescaleWords(e, st, en);
      out.push({ start: st, end: en, text: e.text, trans: e.trans || '', bg: !!e.bg, words });
    }
    const mainCount = pairs.length;
    const localCount = [...localByE.keys()].filter((i) => !pairByE.has(i)).length;
    const matched = mainCount + localCount;
    const stats = {
      duration: round3(dur),
      lines: n,
      matched: { total: matched, main: mainCount, local: localCount, interpolated: n - matched, ratio: n ? round3(matched / n) : 0 },
      embeddedTimeline: { compared: aff.pairs, slope: round3(aff.slope || 0), intercept: round3(aff.intercept || 0), mae: round3(aff.mae || 0), consistent: !!aff.consistent, consistency: round3(aff.consistency || 0), weight: round3(effW) },
      snap: { snapped: maps.filter((m) => m && m.snapped).length, avgShift: round3(maps.filter((m) => m && m.snapped).reduce((s, m) => s + Math.abs(m.shift), 0) / Math.max(1, maps.filter((m) => m && m.snapped).length)) },
      localReAsr: { gaps: (p.local || []).length, segments: (p.local || []).reduce((s, l) => s + ((l.segments && l.segments.length) || 0), 0), matched: localCount }
    };
    return { lines: out, map: maps, stats, _affine: aff, _effW: effW };
  }

  function rescaleWords(e, newStart, newEnd) {
    if (!e.words || !e.words.length) return [];
    let oldDur = (e.end != null && e.start != null && e.end > e.start + 0.05) ? e.end - e.start : 0;
    if (!(oldDur > 0.05)) {
      for (const w of e.words) oldDur = Math.max(oldDur, (w.t || 0) + (w.d != null ? w.d : 0.2));
    }
    if (!(oldDur > 0.05)) return [];
    const k = (newEnd - newStart) / oldDur;
    if (!(k > 0.15) || !isFinite(k)) return [];
    return e.words.map((w) => ({ t: round3((w.t || 0) * k), d: w.d != null ? round3(w.d * k) : null, text: w.text }));
  }

  /* ------------------------------ 内嵌歌词读取/解析 ------------------------------ */
  function parseEmbeddedRaw(item) {
    const F = MS.lyricFmt;
    const text = String(item.text || '').replace(/^\uFEFF/, '');
    if (!text.trim() || !F) return null;
    const fmt = String(item.format || '').toLowerCase();
    let pf;
    if (fmt === 'ttml' || fmt.includes('ttml') || /^\s*<tt[\s>]/i.test(text)) pf = 'ttml';
    else if (fmt === 'yrc') pf = 'yrc';
    else if (fmt === 'qrc') pf = 'qrc';
    else if (fmt === 'krc') pf = 'krc';
    else if (fmt === 'srt') pf = 'srt';
    else if (fmt === 'vtt') pf = 'vtt';
    else if (fmt.startsWith('lrc') || fmt.startsWith('a2') || fmt.startsWith('spl') || fmt.startsWith('eslyric')) pf = 'lrc';
    else pf = F.detect(text) || 'lrc';
    let res;
    try { res = F.parse(text, { format: pf }); } catch { return null; }
    if (pf === 'txt' && /<\d{1,3}:\d{1,2}[.:]\d{1,3}>/.test(text)) { try { res = F.parse(text, { format: 'lrc' }); } catch {} }
    if (!res || !res.lines || !res.lines.length) return null;
    return res;
  }

  /** 从音频文件标签中选一段最合适的内嵌歌词（优先带时间轴的） */
  async function readEmbedded(asset) {
    if (!asset || !asset.path) return { ok: false, available: false, error: '素材没有本地路径', items: [] };
    let r;
    try { r = await window.api.tags.read(asset.path); } catch (e) { return { ok: false, available: false, error: String(e && e.message || e), items: [] }; }
    if (!r || !r.ok) return { ok: false, available: false, error: (r && r.error) || '读取标签失败', items: [] };
    const tags = r.tags || {};
    const items = [];
    for (const it of r.lyrics || []) {
      const parsed = parseEmbeddedRaw(it);
      if (!parsed) continue;
      const hasTimes = parsed.lines.some((l) => l.start != null);
      let score = (it.synced || hasTimes ? 1000 : 0) + Math.min(300, parsed.lines.length) + Math.min(400, Math.round(String(it.text || '').length / 4));
      if (it.wordLevel) score += 20;
      items.push({ item: it, parsed, hasTimes, score, format: parsed.format || it.format || '', label: it.label || it.field || it.format || '歌词', synced: !!(it.synced || hasTimes) });
    }
    items.sort((a, b) => b.score - a.score);
    const best = items[0] || null;
    return { ok: true, available: !!best, tags, best, items, lyricCount: items.length, rawCount: (r.lyrics || []).length };
  }

  /* ------------------------------ 局部裁窗 ASR ------------------------------ */
  async function runSliceAsr(feat, from, to, opts) {
    const SR = 16000, mono = feat.mono;
    if (!mono || !mono.length) return { ok: false, segments: [], error: '缺少 16k 单声道数据' };
    const a = Math.max(0, Math.floor(from * SR)), b = Math.min(mono.length, Math.ceil(to * SR));
    if (b - a < SR * 0.8) return { ok: false, segments: [], error: '间隙过短' };
    const slice = mono.slice(a, b);
    const wav = MS.wav.encodeChannels([slice], SR);
    const tf = await window.api.audio.tempFile(wav, 'wav');
    if (!tf || !tf.ok) return { ok: false, segments: [], error: '无法创建临时 WAV' };
    try {
      const cfg = (MS.state && MS.state.settings && MS.state.settings.asr) || {};
      const r = await window.api.asr.run({
        wavPath: tf.path, modelPath: opts.modelPath != null ? opts.modelPath : cfg.modelPath,
        exePath: opts.exePath != null ? opts.exePath : (cfg.exePath || undefined),
        language: opts.language || cfg.language || 'zh', threads: cfg.threads || 0, prompt: ''
      });
      if (!r || !r.ok) return { ok: false, segments: [], error: (r && r.error) || '局部识别失败' };
      const offset = a / SR;
      const cleaned = cleanAsr(r.lines || [], null);
      const segments = cleaned.lines.map((l) => {
        const seg = { start: l.start + offset, end: l.end + offset, text: l.text };
        if (l.tokens) seg.tokens = l.tokens.map((w) => ({ start: w.start + offset, end: w.end + offset, text: w.text }));
        if (l.tokenStart != null) seg.tokenStart = l.tokenStart + offset;
        if (l.tokenEnd != null) seg.tokenEnd = l.tokenEnd + offset;
        return seg;
      });
      return { ok: true, segments, offset, from, to };
    } catch (e) {
      return { ok: false, segments: [], error: String(e && e.message || e) };
    } finally {
      try { await window.api.deleteFile(tf.path); } catch {}
    }
  }

  /* ------------------------------ 在线歌词源（SPW-Lyrics 整合） ------------------------------ */
  function onlineModeOf(rawOpts) {
    const o = rawOpts || {};
    const v = o.onlineLyrics;
    if (v === false || v === 0 || v === '0' || v === 'off' || v === 'false' || v === '关闭') return 'off';
    const m = String(o.onlineMode || (typeof v === 'string' ? v : '')).toLowerCase();
    if (m === 'always' || m === 'prefer' || m === 'force' || m === 'online') return 'always';
    if (m === 'fallback') return 'fallback';
    return 'auto';
  }
  function onlineRankOf(q) { return q === 'karaoke_synced' ? 2 : q === 'line_synced' ? 1 : 0; }
  function localEmbedProfile(lines) {
    const primary = (lines || []).filter((l) => l && l.text && !l.bg);
    const timed = primary.filter((l) => l.start != null && isFinite(l.start));
    const wordTimed = timed.filter((l) => Array.isArray(l.words) && l.words.length).length;
    const rank = !timed.length ? 0 : (wordTimed * 10 >= timed.length * 8 && wordTimed > 0 ? 2 : 1);
    const endTimed = timed.filter((l) => l.end != null && isFinite(l.end) && l.end >= l.start).length;
    return { count: primary.length, timed: timed.length, rank, bucket: Math.floor((timed.length / Math.max(1, primary.length)) * 20), endBucket: Math.floor((endTimed / Math.max(1, timed.length)) * 10), wordTimed };
  }
  function onlineLinesToEmbed(lines) {
    const out = [];
    for (const l of lines || []) {
      if (!l || !l.text || !String(l.text).trim()) continue;
      const start = l.startMs != null && isFinite(l.startMs) ? +l.startMs / 1000 : null;
      const end = l.endMs != null && isFinite(l.endMs) ? +l.endMs / 1000 : null;
      const words = Array.isArray(l.words) ? l.words.filter((w) => w && w.text && w.startMs != null).map((w) => ({
        text: String(w.text), t: +w.startMs / 1000, d: Math.max(0.01, ((w.endMs != null ? +w.endMs : +w.startMs + 300) - +w.startMs) / 1000)
      })) : [];
      out.push({ start, end, text: String(l.text).trim(), trans: l.translation || '', bg: !!l.background, words });
    }
    return out;
  }
  function fitEmbedToAsr(embed, asr) {
    if (!embed || !embed.length || !asr || !asr.length) return { matched: 0, ratio: 0, avgSim: 0 };
    const pairs = dpMatch(embed, asr, 0.3);
    let sum = 0;
    for (const p of pairs) sum += (p.s || 0);
    return { matched: pairs.length, ratio: pairs.length / embed.length, avgSim: pairs.length ? sum / pairs.length : 0 };
  }
  async function resolveOnlineForAsset(asset, tags, duration, rawOpts, report) {
    const mode = onlineModeOf(rawOpts);
    const bridge = window.api && window.api.onlineLyrics;
    if (mode === 'off') return { mode, enabled: false, found: false, lines: [], error: '' };
    if (!bridge || typeof bridge.resolve !== 'function') return { mode, enabled: false, found: false, lines: [], error: '当前运行环境未提供在线歌词接口' };
    report && report('online', 7, '正在检索在线歌词源（SPW-Lyrics 匹配/质量排序）…');
    const query = {
      title: tags.title || '', artists: tags.artist || tags.artists || '', album: tags.album || '',
      path: asset.path || '', durationMs: duration && isFinite(duration) ? Math.round(duration * 1000) : null
    };
    const options = { cache: rawOpts.onlineCache !== false };
    if (rawOpts.onlineSources != null) options.sources = rawOpts.onlineSources;
    if (rawOpts.onlineProviderTimeoutMs != null) options.providerTimeoutMs = +rawOpts.onlineProviderTimeoutMs;
    if (rawOpts.onlineTimeoutMs != null) options.totalTimeoutMs = +rawOpts.onlineTimeoutMs;
    let res;
    try { res = await bridge.resolve(query, options); }
    catch (e) { return { mode, enabled: true, found: false, lines: [], error: String(e && e.message || e) }; }
    if (!res || res.ok === false || !res.found || !Array.isArray(res.lines) || !res.lines.length) {
      return {
        mode, enabled: true, found: false, lines: [], error: (res && res.error) || '',
        attempts: ((res && res.attempts) || []).map((a) => ({ source: a.source, status: a.status, candidateCount: a.candidateCount, error: a.error || '', durationMs: a.durationMs })),
        durationMs: res && res.durationMs, cached: !!(res && res.cached), ambiguous: false
      };
    }
    const cleanTags = { title: tags.title || (res.candidate && res.candidate.title) || '', artist: tags.artist || ((res.candidate && res.candidate.artists) || []).join(' / ') || '', album: tags.album || (res.candidate && res.candidate.album) || '' };
    const rawLines = onlineLinesToEmbed(res.lines);
    const cleaned = cleanEmbedded(rawLines, cleanTags);
    return {
      mode, enabled: true, found: true, lines: cleaned.lines, rawLineCount: rawLines.length, removed: cleaned.removed.length,
      source: res.source || '', sourceName: res.sourceName || res.source || '', candidate: res.candidate || null,
      metadata: res.metadata || null,
      match: res.match || null, quality: res.quality || 'plain', profile: res.profile || null,
      attempts: (res.attempts || []).map((a) => ({ source: a.source, status: a.status, candidateCount: a.candidateCount, error: a.error || '', durationMs: a.durationMs })),
      durationMs: res.durationMs || 0, cached: !!res.cached
    };
  }

  /* ------------------------------ SPW-Lyrics 离线 AI 打轴（HubertFA + HTDemucs） ------------------------------ */
  function spwBuildLyric(lines) {
    const fmt = (t) => {
      const v = Math.max(0, +t || 0);
      const m = Math.floor(v / 60), sec = v - m * 60;
      return `[${String(m).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}]`;
    };
    return (lines || []).map((l) => {
      const tx = String((l && l.text) || '').replace(/\r?\n/g, ' ').trim();
      const has = l && l.start != null && isFinite(l.start);
      return (has ? fmt(l.start) : '') + tx;
    }).filter((x) => x.trim()).join('\n');
  }
  async function alignWithSpw(asset, rawOpts, report, ctx) {
    const { duration, tags, embInfo, embedLines, usedEmbedded, embedSource, chosenLabel, onlineInfo } = ctx;
    const bridge = window.api && window.api.spw;
    if (!bridge || typeof bridge.align !== 'function') {
      throw Object.assign(new Error('当前运行环境未提供 SPW 离线打轴接口'), { code: 'SPW_UNAVAILABLE' });
    }
    if (!usedEmbedded || !embedLines.length) {
      throw Object.assign(new Error('SPW 离线打轴需要歌词文本：本地内嵌歌词与在线歌词源均未命中，请开启在线歌词源或先导入带内嵌歌词的音频'), { code: 'NO_LYRICS' });
    }
    // 仅把非空文本行送入 SPW（保持顺序），并记录其回原 embedLines 的索引，避免空行导致行号错位
    const send = [];
    for (let i = 0; i < embedLines.length; i++) {
      const l = embedLines[i];
      if (l && String(l.text || '').replace(/\r?\n/g, ' ').trim()) send.push({ idx: i, line: l });
    }
    const lyricText = spwBuildLyric(send.map((x) => x.line));
    if (!lyricText.trim()) throw Object.assign(new Error('没有可对齐的歌词文本'), { code: 'NO_LYRICS' });
    const stageName = { separate: 'HTDemucs 分离人声', asr: 'HubertFA 识别音素帧', align: '音素级 Viterbi 强制对齐' };
    const jobId = 'spw-' + Date.now();
    let offProg = null;
    if (typeof bridge.onProgress === 'function') {
      offProg = bridge.onProgress((d) => {
        if (!d || d.jobId !== jobId) return;
        const pct = 12 + Math.max(0, Math.min(1, +d.frac || 0)) * 84;
        report('spw', pct, `SPW 离线 AI 打轴 · ${stageName[d.stage] || d.stage}（${Math.round((+d.frac || 0) * 100)}%）`);
      });
    }
    report('spw', 12, '正在启动 SPW 离线 AI 打轴（HTDemucs 人声分离 + HubertFA 音素对齐）…');
    let res;
    try {
      const spwReq = { jobId, audioPath: asset.path, lyricText, title: tags.title || '', artist: tags.artist || '', lead: rawOpts.spwLead != null ? +rawOpts.spwLead : 0.45 };
      if (rawOpts.saveStems === true || rawOpts.stems === true) spwReq.saveStems = true;
      if (rawOpts.stemsDir) spwReq.stemsDir = rawOpts.stemsDir;
      res = await bridge.align(spwReq);
    } finally { if (offProg) { try { offProg(); } catch {} } }
    if (!res || !res.ok) {
      const msg = (res && (res.error || (res.info && res.info.reason))) || 'SPW 离线打轴失败';
      throw Object.assign(new Error(msg), { code: 'SPW_FAILED', detail: res && res.info || null });
    }
    const sl = Array.isArray(res.lines) ? res.lines : [];
    // 按送入顺序把模型返回的开始时间映射回原歌词行（以 index 对齐；若数量不符则按顺序尽力匹配）
    const outLines = embedLines.map((src) => ({ start: null, end: src && src.end != null ? src.end : null, text: (src && src.text) || '', trans: (src && src.trans) || '', bg: !!(src && src.bg), words: [] }));
    let matched = 0;
    for (let k = 0; k < send.length; k++) {
      const got = sl[k];
      if (got && got.start != null && isFinite(got.start)) {
        outLines[send[k].idx].start = Math.max(0, Math.min(duration, +got.start));
        matched++;
      } else if (send[k].line && send[k].line.start != null && isFinite(send[k].line.start)) {
        outLines[send[k].idx].start = Math.max(0, Math.min(duration, +send[k].line.start));
      }
    }
    if (matched === 0) throw Object.assign(new Error('SPW 离线打轴没有返回可用的时间轴'), { code: 'SPW_EMPTY' });
    // 模型未定位的行（含被跳过的版权/不可读行）：用相邻已定位行的开始时间线性插值，保持单调
    for (let i = 0; i < outLines.length; i++) {
      if (outLines[i].start != null) continue;
      let p = i - 1; while (p >= 0 && outLines[p].start == null) p--;
      let n = i + 1; while (n < outLines.length && outLines[n].start == null) n++;
      let st;
      if (p >= 0 && n < outLines.length) st = outLines[p].start + (outLines[n].start - outLines[p].start) * ((i - p) / (n - p));
      else if (p >= 0) st = Math.min(duration, outLines[p].start + 2.5 * (i - p));
      else if (n < outLines.length) st = Math.max(0, outLines[n].start - 2.5 * (n - i));
      else st = 0;
      outLines[i].start = Math.max(0, Math.min(duration, st));
    }
    for (let i = 0; i < outLines.length; i++) {
      const cur = outLines[i];
      let nextStart = null;
      for (let j = i + 1; j < outLines.length; j++) { if (outLines[j].start != null && outLines[j].start > cur.start + 0.02) { nextStart = outLines[j].start; break; } }
      let end = nextStart != null ? Math.max(cur.start + 0.3, nextStart - 0.10) : Math.min(duration, cur.start + 3.6);
      if (end <= cur.start + 0.05) end = Math.min(duration, cur.start + 0.3);
      if (duration && end > duration) end = duration;
      cur.end = round3(end);
      cur.start = round3(cur.start);
    }
    // 全自动打轴：优先使用 SPW 模型由 Viterbi 状态路径推导的逐字时间；旧版推理器未返回时按字符/词均分补齐
    let wordTimed = 0;
    for (let k = 0; k < send.length; k++) {
      const got = sl[k];
      const cur = outLines[send[k].idx];
      if (!cur || cur.start == null) continue;
      let ws = [];
      if (got && Array.isArray(got.words) && got.words.length) {
        ws = got.words.filter((w) => w && w.text && isFinite(+w.start)).map((w) => {
          const st = Math.max(cur.start, Math.min(cur.end, +w.start));
          const en = Math.max(st + 0.03, Math.min(cur.end, isFinite(+w.end) ? +w.end : st + 0.2));
          return { t: round3(st - cur.start), d: round3(en - st), text: String(w.text) };
        }).filter((w) => w.text.trim());
      }
      if (!ws.length && MS.lyricFmt && typeof MS.lyricFmt.splitWordsByChars === 'function') {
        try { ws = MS.lyricFmt.splitWordsByChars(cur); } catch {}
      }
      if (ws.length) {
        // 首字必须从行首开始、末端不超过行尾
        ws[0].t = 0;
        const last = ws[ws.length - 1];
        if (last.t + last.d > cur.end - cur.start) last.d = Math.max(0.03, round3(cur.end - cur.start - last.t));
        cur.words = ws;
        if (ws.length > 1) wordTimed++;
      }
    }
    const lines = outLines;
    const info = res.info || {};
    const stats = {
      lines: lines.length,
      matched: { total: matched, lines: lines.length, ratio: lines.length ? matched / lines.length : 0, local: 0, interpolated: 0 },
      snap: { snapped: 0, total: lines.length },
      embeddedTimeline: { consistent: false, weight: 0, mae: 0 },
      embedded: {
        available: !!(embInfo && embInfo.available) || !!(onlineInfo && onlineInfo.found), used: true, source: chosenLabel || '', origin: embedSource || 'local',
        rawLines: embedLines.length, usedLines: embedLines.length, removed: 0, removedReasons: {},
        localAvailable: !!(embInfo && embInfo.available), tags: { title: tags.title || '', artist: tags.artist || '', album: tags.album || '' }
      },
      online: {
        enabled: !!(onlineInfo && onlineInfo.enabled), mode: (onlineInfo && onlineInfo.mode) || 'off', found: !!(onlineInfo && onlineInfo.found), used: embedSource === 'online',
        source: (onlineInfo && onlineInfo.source) || '', sourceName: (onlineInfo && onlineInfo.sourceName) || '',
        candidate: onlineInfo && onlineInfo.candidate ? { title: onlineInfo.candidate.title, artists: onlineInfo.candidate.artists, album: onlineInfo.candidate.album, durationMs: onlineInfo.candidate.durationMs, qualityHint: onlineInfo.candidate.qualityHint } : null,
        metadata: (onlineInfo && onlineInfo.metadata) || null,
        match: (onlineInfo && onlineInfo.match) || null, quality: (onlineInfo && onlineInfo.quality) || '',
        lines: onlineInfo && onlineInfo.found ? (onlineInfo.rawLineCount || onlineInfo.lines.length) : 0, usedLines: embedSource === 'online' ? embedLines.length : 0,
        cached: !!(onlineInfo && onlineInfo.cached), durationMs: (onlineInfo && onlineInfo.durationMs) || 0, error: (onlineInfo && onlineInfo.error) || '',
        attempts: ((onlineInfo && onlineInfo.attempts) || []).map((a) => ({ source: a.source, status: a.status, candidates: a.candidateCount, durationMs: a.durationMs, error: a.error || '' }))
      },
      asr: { raw: 0, used: 0, model: 'spw-hubertfa+htdemucs' },
      spw: {
        enabled: true, used: true, ok: true, engine: 'spw-lyrics-hubertfa-htdemucs', engineName: 'SPW-Lyrics 离线 AI 打轴',
        mode: info.mode || '', aligned: info.aligned != null ? info.aligned : matched, skipped: info.skipped || 0,
        shiftMedian: info.shift_median != null ? info.shift_median : null, shiftMax: info.shift_max != null ? info.shift_max : null,
        elapsed: info.elapsed != null ? info.elapsed : (res.durationMs || 0) / 1000, durationMs: res.durationMs || 0,
        total: res.total != null ? res.total : lines.length, count: res.count != null ? res.count : lines.length,
        wordTimed, wordsMode: info.wordLines ? 'model-path' : 'char-fallback',
        stems: res.stems || null
      },
      localReAsr: { gaps: 0, tried: 0, ok: 0, segments: 0, matched: 0, errors: [] },
      warnings: []
    };
    if (embedSource === 'online') stats.warnings.push(`已使用在线歌词源：${onlineInfo.sourceName || onlineInfo.source}（质量 ${onlineInfo.quality || 'unknown'}）`);
    else stats.warnings.push('使用本地内嵌歌词文本；时间轴由 SPW 离线 AI 打轴（HTDemucs 人声分离 + HubertFA 音素对齐）重排');
    if (info.skipped) stats.warnings.push(`${info.skipped} 行含不可读字符，已保留原时间戳`);
    report('done', 100, `SPW 打轴完成：${lines.length} 行（${info.mode === 'anchored' ? '锚定窗口细化' : '全曲自由对齐'}，耗时 ${Math.round((res.durationMs || 0) / 1000)}s）`, { done: true });
    return {
      ok: true, assetId: asset.id, assetName: asset.name, path: asset.path || '', duration: round3(duration),
      usedEmbedded: true, embeddedSource: embedSource || 'local', onlineSource: (onlineInfo && onlineInfo.source) || '',
      lines, map: lines.map(() => ({ via: 'spw', s: 1 })), stats,
      stems: res.stems || null, meta: metaFromAlign(tags, onlineInfo, asset)
    };
  }

  function metaFromAlign(tags, onlineInfo, asset) {
    if (!MS.meta) return null;
    const src = MS.meta.fromSource({ ok: true, tags: tags || {} }, (asset && asset.path) || '');
    const on = MS.meta.fromOnline({ found: !!(onlineInfo && onlineInfo.found), candidate: onlineInfo && onlineInfo.candidate, metadata: onlineInfo && onlineInfo.metadata, sourceName: onlineInfo && onlineInfo.sourceName });
    if (on) {
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'coverUrl']) if (on[k] && !src[k]) src[k] = on[k];
      if (on.source) src.source = on.source;
    }
    return src;
  }

  /* ------------------------------ 单曲对齐流水线 ------------------------------ */
  async function alignAsset(asset, options, onProgress) {
    const opts = normalizeOpts(options);
    const rawOpts = options || {};
    const report = (stage, percent, message, extra) => {
      const payload = Object.assign({ assetId: asset && asset.id, assetName: asset && asset.name, stage, percent: Math.round(percent), message: message || '' }, extra || {});
      if (onProgress) { try { onProgress(payload); } catch {} }
      if (MS.bus) MS.bus.emit('align:progress', payload);
    };
    if (!asset) throw Object.assign(new Error('找不到要处理的音频素材'), { code: 'NOT_FOUND' });
    report('prepare', 2, '正在加载音频…');
    const A = MS.audio;
    const ab = (A.buffers && A.buffers.get(asset.id)) || await A.loadAsset(asset);
    const duration = ab.duration;
    const fullRef = { ...asset, duration: asset.duration || duration };

    // 1) 内嵌歌词 + 在线歌词源（SPW-Lyrics：多源检索 → 匹配硬门槛 → 歌词质量排序）
    report('embedded', 6, '正在读取内嵌歌词…');
    let embInfo = null;
    if (rawOpts.useEmbedded !== false) {
      try { embInfo = await readEmbedded(asset); } catch (e) { embInfo = { ok: false, available: false, error: String(e && e.message || e), items: [] }; }
    }
    const rawTags = (embInfo && embInfo.tags) || {};
    const cleanedTagSrc = MS.meta ? MS.meta.fromSource({ ok: true, tags: rawTags }, asset.path || '') : null;
    const tags = { ...rawTags };
    if (cleanedTagSrc) {
      for (const k of ['title', 'artist', 'album', 'year', 'genre', 'composer', 'track']) if (cleanedTagSrc[k]) tags[k] = cleanedTagSrc[k];
    }
    let embedLines = [], usedEmbedded = false, embedCleanInfo = null, chosenLabel = '', embedSource = 'none';
    if (embInfo && embInfo.available && embInfo.best) {
      const raw = embInfo.best.parsed.lines;
      embedCleanInfo = cleanEmbedded(raw, tags);
      if (embedCleanInfo.lines.length) {
        embedLines = embedCleanInfo.lines; usedEmbedded = true; embedSource = 'local';
        chosenLabel = `${embInfo.best.label}${embInfo.best.format ? ' · ' + embInfo.best.format : ''}`;
      }
    }
    // 在线歌词独立检索：有音频路径时才可通过标签/文件名识别歌曲
    let onlineInfo = { mode: onlineModeOf(rawOpts), enabled: false, found: false, lines: [] };
    if (asset.path && (rawOpts.onlineLyrics !== false)) {
      onlineInfo = await resolveOnlineForAsset(asset, tags, duration, rawOpts, report);
    }
    if (onlineInfo.found && onlineInfo.lines.length) {
      const localP = localEmbedProfile(embedLines);
      const onlineRank = onlineRankOf(onlineInfo.quality);
      const onlineHealthy = !onlineInfo.profile || (onlineInfo.profile.timelineHealthy !== false && onlineInfo.profile.bodyComplete !== false);
      const matchScore = (onlineInfo.match && onlineInfo.match.score) || 0;
      let takeOnline = false;
      if (!usedEmbedded) takeOnline = onlineRank > 0 || onlineInfo.lines.length > 0;
      else if (onlineInfo.mode === 'always') takeOnline = onlineRank > 0 || onlineInfo.lines.length >= 2;
      else if (onlineInfo.mode === 'fallback') takeOnline = localP.rank === 0 && onlineRank > 0;
      else if (onlineRank > localP.rank && onlineHealthy && matchScore >= 0.85) takeOnline = true;
      else if (onlineRank === localP.rank && onlineRank > 0 && onlineHealthy && matchScore >= 0.92 && (onlineInfo.profile && (onlineInfo.profile.timingCoverageBucket || 0) >= localP.bucket + 2)) takeOnline = true;
      if (takeOnline) {
        embedLines = onlineInfo.lines; embedCleanInfo = { lines: onlineInfo.lines, removed: [] };
        usedEmbedded = true; embedSource = 'online';
        chosenLabel = `在线歌词 · ${onlineInfo.sourceName || onlineInfo.source}`;
      }
    }
    onlineInfo.used = embedSource === 'online';

    // 1.5) SPW 离线 AI 打轴引擎（可选）：HTDemucs 人声分离 + HubertFA 音素帧 + Viterbi 强制对齐
    if (String(rawOpts.engine || '').toLowerCase() === 'spw' || rawOpts.spwAlign === true) {
      return await alignWithSpw(asset, rawOpts, report, { duration, tags, embInfo, embedLines, usedEmbedded, embedSource, chosenLabel, onlineInfo });
    }

    // 2) 全曲 whisper 识别
    report('asr', 10, '正在启动 whisper.cpp 识别整曲人声…');
    let stageLabel = '整曲人声识别';
    const asrBridge = (d) => { if (d && d.percent != null) report('asr', 12 + d.percent * 0.4, stageLabel + (d.message ? ' · ' + d.message : '')); };
    if (MS.bus) MS.bus.on('asr:progress', asrBridge);
    let asrRes;
    try {
      asrRes = await MS.app.runASR(fullRef, { language: rawOpts.language, prompt: rawOpts.prompt, modelPath: rawOpts.modelPath, exePath: rawOpts.exePath });
    } finally { if (MS.bus) MS.bus.off('asr:progress', asrBridge); }
    if (!asrRes || !asrRes.ok) {
      throw Object.assign(new Error((asrRes && asrRes.error) || 'whisper.cpp 识别失败'), { code: 'ASR_FAILED' });
    }
    const asrClean = cleanAsr(asrRes.lines || [], tags);
    if (!asrClean.lines.length) throw Object.assign(new Error('识别完成但没有得到可用的人声片段，请确认音频里有人声或换用更大的模型'), { code: 'ASR_EMPTY' });
    // 若本地内嵌歌词与识别文本严重错配，而在线歌词明显更贴合人声，则自动切换为在线歌词
    if (embedSource === 'local' && onlineInfo.found && onlineInfo.lines.length && onlineRankOf(onlineInfo.quality) > 0) {
      const lf = fitEmbedToAsr(embedLines, asrClean.lines), of = fitEmbedToAsr(onlineInfo.lines, asrClean.lines);
      const localBad = lf.ratio < 0.38 || (lf.ratio < 0.55 && lf.avgSim < 0.45);
      const onlineBetter = of.ratio >= lf.ratio + 0.12 || (of.avgSim >= lf.avgSim + 0.14 && of.ratio >= 0.35);
      if (localBad && onlineBetter) {
        embedLines = onlineInfo.lines; embedCleanInfo = { lines: onlineInfo.lines, removed: [] };
        usedEmbedded = true; embedSource = 'online'; onlineInfo.used = true;
        chosenLabel = `在线歌词 · ${onlineInfo.sourceName || onlineInfo.source}`;
      }
    }

    // 3) 音频特征
    report('analyze', 56, '正在分析人声频谱（onset / 人声能量）…');
    let feat = null;
    try { feat = analyzeBuffer(ab); feat.mono = feat.mono || null; } catch (e) { console.warn('[align] analyzeBuffer failed', e); feat = null; }
    if (!feat) feat = { duration, env: new Float32Array(0), band: new Float32Array(0), hopSec: 0.016, envT0: 0, bandT0: 0, mono: null };

    // 4) 局部补识别（针对未匹配歌词的大间隙）
    let localResults = [], gaps = [], localTried = 0, localErrors = [];
    if (usedEmbedded && opts.reAsr && opts.maxLocalGaps > 0) {
      const pairs = dpMatch(embedLines, asrClean.lines, 0.3);
      gaps = findGaps(embedLines, asrClean.lines, pairs, duration);
      const todo = gaps.slice(0, opts.maxLocalGaps);
      if (todo.length) stageLabel = '间隙局部补识别';
      for (let gi = 0; gi < todo.length; gi++) {
        const g = todo[gi];
        report('local-asr', 58 + (gi / todo.length) * 12, `局部补识别：${g.from.toFixed(1)}s – ${g.to.toFixed(1)}s（${g.lineIdxs.length} 行）…`);
        localTried++;
        const r = await runSliceAsr(feat, g.from, g.to, { language: rawOpts.language, prompt: rawOpts.prompt, modelPath: rawOpts.modelPath, exePath: rawOpts.exePath });
        if (r.ok && r.segments.length) localResults.push({ gapIndex: g.index, segments: r.segments });
        else if (!r.ok) localErrors.push({ gap: g.index, error: r.error });
      }
    }

    // 5) 对齐核心
    report('align', 74, '正在融合内嵌歌词与识别时间轴…');
    let coreInputEmbed = embedLines, hasEmbedded = usedEmbedded;
    if (!hasEmbedded) {
      // 无内嵌歌词：把清洗后的 ASR 作为文本，逐行对齐 / 吸附
      coreInputEmbed = asrClean.lines.map((l) => ({ start: l.start, end: l.end, text: l.text, trans: '', words: [], bg: false }));
      hasEmbedded = false;
    }
    const core = alignCore({ embedded: coreInputEmbed, asr: asrClean.lines, local: localResults, gaps, feat, options: opts, hasEmbedded });
    const F = MS.lyricFmt;
    const lines = core.lines.map((l) => {
      if (F && F.makeLine) { const m = F.makeLine(l); if (!l.words || !l.words.length) delete m.words; return m; }
      return { start: l.start, end: l.end, text: l.text, trans: l.trans, bg: l.bg, words: l.words || [] };
    });
    const stats = {
      ...core.stats,
      embedded: {
        available: !!(embInfo && embInfo.available) || onlineInfo.found, used: usedEmbedded, source: chosenLabel, origin: embedSource,
        rawLines: embedSource === 'online' ? (onlineInfo.rawLineCount || onlineInfo.lines.length) : (embedCleanInfo ? ((embInfo && embInfo.best && embInfo.best.parsed.lines.length) || 0) : 0),
        usedLines: usedEmbedded ? embedLines.length : 0,
        removed: embedSource === 'online' ? (onlineInfo.removed || 0) : (embedCleanInfo ? embedCleanInfo.removed.length : 0),
        removedReasons: embedSource === 'online' ? {} : (embedCleanInfo ? summarizeRemoved(embedCleanInfo.removed) : {}),
        localAvailable: !!(embInfo && embInfo.available),
        tags: { title: tags.title || '', artist: tags.artist || '', album: tags.album || '' }
      },
      online: {
        enabled: onlineInfo.enabled, mode: onlineInfo.mode, found: !!onlineInfo.found, used: !!onlineInfo.used,
        source: onlineInfo.source || '', sourceName: onlineInfo.sourceName || '',
        candidate: onlineInfo.candidate ? { title: onlineInfo.candidate.title, artists: onlineInfo.candidate.artists, album: onlineInfo.candidate.album, durationMs: onlineInfo.candidate.durationMs, qualityHint: onlineInfo.candidate.qualityHint } : null,
        metadata: onlineInfo.metadata || null,
        match: onlineInfo.match || null, quality: onlineInfo.quality || '',
        lines: onlineInfo.found ? (onlineInfo.rawLineCount || onlineInfo.lines.length) : 0,
        usedLines: onlineInfo.used ? onlineInfo.lines.length : 0,
        cached: !!onlineInfo.cached, durationMs: onlineInfo.durationMs || 0,
        error: onlineInfo.error || '',
        attempts: (onlineInfo.attempts || []).map((a) => ({ source: a.source, status: a.status, candidates: a.candidateCount, durationMs: a.durationMs, error: a.error || '' }))
      },
      asr: { raw: asrClean.rawCount, used: asrClean.lines.length, model: rawOpts.modelPath || (MS.state && MS.state.settings && MS.state.settings.asr && MS.state.settings.asr.modelPath) || 'builtin' },
      localReAsr: { gaps: gaps.length, tried: localTried, ok: localResults.length, segments: localResults.reduce((s, r) => s + r.segments.length, 0), matched: core.stats.localReAsr.matched, errors: localErrors },
      warnings: []
    };
    if (!usedEmbedded) stats.warnings.push(onlineInfo.enabled && onlineInfo.found ? '在线歌词源命中但未通过清洗/时间轴门槛，已直接使用模型识别文本与时间轴' : '未读取到可用歌词（本地内嵌与在线源均未命中），已直接使用模型识别文本与时间轴');
    else if (embedSource === 'online') stats.warnings.push(`已使用在线歌词源：${onlineInfo.sourceName || onlineInfo.source}（质量 ${onlineInfo.quality || 'unknown'}）`);
    if (usedEmbedded && stats.matched.interpolated > 0) stats.warnings.push(`${stats.matched.interpolated} 行未能与识别文本或局部补识别匹配，按相邻锚点插值`);
    if (!feat.env.length) stats.warnings.push('音频特征分析失败，起音吸附与能量行尾检测未生效（仅用模型时间）');
    if (feat) feat.mono = null;
    report('done', 100, `对齐完成：${lines.length} 行（匹配 ${stats.matched.total}/${lines.length}）`, { done: true });
    return {
      ok: true, assetId: asset.id, assetName: asset.name, path: asset.path || '', duration: round3(duration),
      usedEmbedded, embeddedSource: embedSource, onlineSource: onlineInfo.source || '', lines, map: core.map, stats,
      meta: metaFromAlign(tags, onlineInfo, asset)
    };
  }
  function summarizeRemoved(arr) {
    const o = {};
    for (const r of arr || []) o[r.reason] = (o[r.reason] || 0) + 1;
    return o;
  }

  /* ------------------------------ 批量模式 ------------------------------ */
  let batchCancel = false;
  function cancelBatch() { batchCancel = true; }

  async function alignBatch(assetIds, options, onProgress) {
    const S = MS.state || {};
    const rawOpts = options || {};
    let assets = [];
    if (Array.isArray(assetIds) && assetIds.length) {
      for (const id of assetIds) { const a = (S.assets || []).find((x) => x.id === id || x.path === id); if (a) assets.push(a); }
    } else {
      assets = (S.assets || []).filter((a) => a && a.path && !a.generated);
    }
    if (!assets.length) throw Object.assign(new Error('没有可处理的音频素材（需要带本地路径的素材）'), { code: 'NO_ASSETS' });
    batchCancel = false;
    const results = [];
    const outDir = rawOpts.outDir ? String(rawOpts.outDir) : '';
    const includeLines = rawOpts.includeLines !== false;
    for (let idx = 0; idx < assets.length; idx++) {
      const asset = assets[idx];
      if (batchCancel) { results.push({ assetId: asset.id, assetName: asset.name, ok: false, cancelled: true, error: '已取消' }); continue; }
      const batchInfo = { index: idx, total: assets.length, assetId: asset.id, assetName: asset.name };
      const prog = (p) => {
        const payload = { ...p, batch: batchInfo };
        if (onProgress) { try { onProgress(payload); } catch {} }
        if (MS.bus) MS.bus.emit('align:batch-progress', payload);
      };
      prog({ stage: 'batch-start', percent: 0, message: `[${idx + 1}/${assets.length}] ${asset.name}` });
      try {
        const r = await alignAsset(asset, { ...rawOpts, outDir: undefined }, null);
        const item = {
          assetId: asset.id, assetName: asset.name, path: asset.path || '', ok: true,
          count: r.lines.length, duration: r.duration, stats: r.stats, usedEmbedded: r.usedEmbedded,
          embeddedSource: r.embeddedSource || '', onlineSource: r.onlineSource || '',
          stems: r.stems || null, meta: r.meta || null
        };
        if (includeLines) item.lines = r.lines;
        if (outDir) {
          try {
            const bn = (window.api.pathAPI ? window.api.pathAPI.basename(asset.path, window.api.pathAPI.extname(asset.path)) : String(asset.name || 'lyrics').replace(/\.[^.]+$/, ''));
            const lrcPath = window.api.pathAPI ? window.api.pathAPI.join(outDir, bn + '.lrc') : outDir + '/' + bn + '.lrc';
            await window.api.mkdir(outDir);
            const text = MS.lyricFmt.toLRC(r.lines.map((l) => ({ ...l, end: l.end })), { bilingual: false });
            await window.api.writeText(lrcPath, text);
            item.lrcPath = lrcPath;
          } catch (e) { item.lrcError = String(e && e.message || e); }
        }
        results.push(item);
      } catch (e) {
        results.push({ assetId: asset.id, assetName: asset.name, path: asset.path || '', ok: false, error: String(e && e.message || e), code: e && e.code || 'ALIGN_FAILED' });
      }
      prog({ stage: 'batch-item-done', percent: 100, message: `[${idx + 1}/${assets.length}] ${asset.name} 完成` });
    }
    const okCount = results.filter((r) => r.ok).length;
    batchCancel = false;
    return { ok: true, total: assets.length, succeeded: okCount, failed: results.length - okCount, outDir: outDir || null, results };
  }

  MS.lyricsAlign = {
    version: '2.4.0',
    norm, tradToSimp, sim, cleanEmbedded, cleanAsr, dpMatch, findGaps, affineConsistency,
    analyzeBuffer, snapStart, refineEnd, alignCore, readEmbedded, parseEmbeddedRaw, runSliceAsr,
    alignAsset, alignBatch, cancelBatch
  };
  MS.align = MS.lyricsAlign;
})();
