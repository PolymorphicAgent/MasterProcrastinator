// Master Procrastinator: the service worker (v1.7.1). It keeps one whole, checked build of the app's own files, so the app opens
// without a connection, and it serves that build until a newer one is taken. A classic script.
//
// Hand-written but for the block between the two marker lines, which tools/stamp.mjs writes (server/lib/swblock.mjs is its
// format). No importScripts, no storage but caches, no clients.claim(), no log, no timer, and nothing is cached at run time.
'use strict';

// <mp-precache>
var PRECACHE = {"version":"2.0.0","build":"19922910c0951bd0","cache":"mp-2.0.0-19922910c0951bd0","files":[
{"url":"ABOUT.md","sha256":"8dd507f2d7cfb4efa3c9e0af5d8febc314318c50de18691e9b97709c780b037a"},
{"url":"img/apple-touch-icon.png","sha256":"5af4ed3a7e4b1dcfe0052fed2d7032d08cfadbd7f8f5f4227640b72467a972de"},
{"url":"img/circle.png","sha256":"ef9bdd3ad7c662a25f61bcaf794a412546b9ff063a4a326b79540daefd37dafd"},
{"url":"img/discord.svg","sha256":"4a41f8ece214084a24d739160d4986eee02aca6159ce1db46339599b7c198310"},
{"url":"img/email.svg","sha256":"824006579d4b4bd78eb325eec01e84978a6feaf0860878b3de71aa25d5435b7e"},
{"url":"img/favicon.ico","sha256":"40c7ac6720622a115ece98079ff7c93a7017d4d401892b2365c4d457a2a8217b"},
{"url":"img/icon-192.png","sha256":"5cb324cebc551616124227dadc06dd3ce87837f0467ee3f056c5e016f16c4025"},
{"url":"img/icon-512.png","sha256":"fe1212202e181680adcda9e38e754438689c0ceda1d6744f210272358d79ce72"},
{"url":"img/icon-maskable-512.png","sha256":"1a1198853062594c9b9ed829efe7661cb0dd629eabda96c4f6fd4ee96ddd007f"},
{"url":"img/logo-140.png","sha256":"ed71b1fa512a95c27f8def56a2e164ce7ed0df0de2565374217a46fe700d0704"},
{"url":"img/logo-280.png","sha256":"d90932b8cb132b14e1fbba94237c8a8fd92ea9db1122db2ff3f0872b05608a90"},
{"url":"img/placeholder.png","sha256":"5cf8f27f5cf9555b89cf12a2e280bb7bf8ff5469cc25c6cd8e4b78b1c40370d1"},
{"url":"img/youtube.svg","sha256":"6913ecaa46113941befd01bd983ac129de0f5fad9a114c8ba0b3a8547518156d"},
{"url":"index.html","sha256":"8b50a263644696e69f93a9457502857a749c68537754c16292ad01dd0427ca8c"},
{"url":"manifest.webmanifest","sha256":"af5aeab1b1ebb9b3cd08f0f74302cf3d63a10e0d6223ca7e4db0c213a81ae9e4"},
{"url":"src/boot/classic.js","sha256":"334a62505760645c4090a24924eeea4786022a66617d68148d5e5a5ca5b7d46e"},
{"url":"src/core/adapters.js","sha256":"322b583c724e757fae8d24eefee519f1faa6806c5c2a5d89af65508ad546d366"},
{"url":"src/core/backups.js","sha256":"0c99c3ddf5801eed47107bcc5dde3c82cc3d009c78d1589e1ae11e676f781ba2"},
{"url":"src/core/blobs.js","sha256":"3d4a8483622cba824d31998936324d6f74f8e564a1b9753add1871014c6ed0a8"},
{"url":"src/core/bus.js","sha256":"796569f2ee97ff5e3e5e77c2e4f33b9e43da1144b6dfc2ea4b5c0aab6897b8ee"},
{"url":"src/core/cleanup.js","sha256":"ebdd0320b482fbc3656557593fbdd331cebce8bfc451d63ca225341bf3a23cb3"},
{"url":"src/core/db.js","sha256":"ae3a9871b1c48d1e41bb737780ef4ee42dc17e37b7138ad250d8c9ef77c705b1"},
{"url":"src/core/ids.js","sha256":"5c8dec79c89f323b1ef02492070591ecb08686776dbd5adb8c93f7212ee2541c"},
{"url":"src/core/inline.js","sha256":"817d333437cd24b9d6814f4431faf34ca87027d23b48c161bbc8c97d7fc799dc"},
{"url":"src/core/io.js","sha256":"d9fb3a92457d576460925b2968602be46972cb39d3d862432886ebbd6618bbec"},
{"url":"src/core/markdown.js","sha256":"a2fdb8b5a2056e0df2ab96789e295ba485af58b91a335ac4ccfd0d97baaccdc0"},
{"url":"src/core/migrate.js","sha256":"cb3e88ecbd61abac4f063abdab87f7718f077cd703e364a7e2370527c08c1c08"},
{"url":"src/core/preview.js","sha256":"69985a9e9c262833d208d637e080f765748bc5d704512639dde00dd4d3660734"},
{"url":"src/core/previewcopy.js","sha256":"4fb9c16944d662bc99b357e764bc60c5df714f2c12ad65db00de114670db7209"},
{"url":"src/core/refs.js","sha256":"55517675258a7ec23594f137f10897f4045026bbdabdf371c22795ecca6e81c2"},
{"url":"src/core/reminders.js","sha256":"1b1f27a7ff28da1f79e086d2f722353aa9fee7eae5ca6af949598e1d7a3883cf"},
{"url":"src/core/schema.js","sha256":"eacf22555bc68c5ca5016d124f22bb30acdab82b96e98287c07dd9fed3e42fe9"},
{"url":"src/core/semver.js","sha256":"16223c7399071b19c1dc3da8976ea96955b5fb995bbc7b1e84aea41ff6599809"},
{"url":"src/core/storage.js","sha256":"e2a9a7105af6dbb484f351edbd28e8adb72092a7b35b78f28a5c30b910945599"},
{"url":"src/core/store.js","sha256":"532636d82cc55c433d192c991a244a8d912241cf3b991909c3bd2c9d82122671"},
{"url":"src/core/tasksave.js","sha256":"e1c9329cee28c704beeff99f684c01af6c594e9201319ed77370bd697b5aa8a2"},
{"url":"src/core/themeschema.js","sha256":"d453d253c9a629f42165ce8ca8d2893b543c5b62818ee5d6ca95a519e6e09aab"},
{"url":"src/core/tiles.js","sha256":"452f15adc7f44f1e9a8e33adfd4dc158dfae2df23b5e54b0d866c2bb757f4020"},
{"url":"src/core/time.js","sha256":"62b03ba98296d9690563deab51897724a5d4fdf5236ce991659ea994d7982f86"},
{"url":"src/core/undo.js","sha256":"7e3fc71e710ea56c62dfbf7a4c1b30ca50ca579096c112559c98d6abaa68c8d1"},
{"url":"src/core/whatsnew.js","sha256":"f976d5abc35ea315d929374fcbe874e06e111d5a604d38236ad70cc7d0b3eea0"},
{"url":"src/fx/control.js","sha256":"ad6c504c9cc026b812804ed7e662fc2274ee413c4686fc4c51a3936e6bd9c97d"},
{"url":"src/fx/particles.js","sha256":"c4791c10e0f9ac826a40b7c2c9a015f891576b42d4e0fd5c7abf17ccac177c86"},
{"url":"src/main.js","sha256":"42ef68ab61733a192f4da4d3dfc4aea673df233d75abdfa9ff615d88882b1d79"},
{"url":"src/net/feedback-send.js","sha256":"dfd0f4b8235c235429cb7bac9b4e5b2753d2bd4a51cab88270c0a7a0ff8ad515"},
{"url":"src/net/feedback.js","sha256":"b370af86673fc29a1b9811666da1a2d753a2b469124e2ff816f4ccf3b0e71275"},
{"url":"src/net/reminders.js","sha256":"eb53c9a473cd00d1f8660459b4faeb1272cf514ab5088a2e7b029559716f4a57"},
{"url":"src/net/updates.js","sha256":"03d1198f4da0fa3f309c311ef98ccab69dcb0d4ccf69547ce14e1c255d8d1067"},
{"url":"src/net/worker.js","sha256":"12bc8894cb9c930531c6a40de78193aacd061895d8825b036a3c163a8abf674d"},
{"url":"src/theme/color.js","sha256":"fcdf30e504f1bd2ae865f2c898b6bdb82ab2e43071fcda619b30987d06181526"},
{"url":"src/theme/draft.js","sha256":"ee623dc8be6e5751bcd1859866dc9505c8ea21a26280c6dd4d0eda31a567fd03"},
{"url":"src/theme/engine.js","sha256":"c608c93a6d4e054ddfb967209a0e1718edc3f2dbe4f7325e1bb760d094ac2058"},
{"url":"src/theme/forcedark.js","sha256":"c5d04e06b0abc3b05148f176651f1fa8b4896948c0adf9725a88653b72907dac"},
{"url":"src/theme/library.js","sha256":"bf3d65961265d1ffc9405998b70b2d07341af39f2c90970bfe19f4fdbb0a9b26"},
{"url":"src/theme/presets.js","sha256":"7a8ef0117187a052355feedadde786884a9c489588340151848e878e24a54937"},
{"url":"src/theme/usercolor.js","sha256":"3abdbe25f9df95d971f9062e31758027b940bc0ed1f4aaa08dc2899bf1a39c61"},
{"url":"src/ui/actions.js","sha256":"24f95f04ef60a10e3fb68a40935deacefd24969f3fa5fb1b9f94d2b1a97ccab9"},
{"url":"src/ui/calendar/model.js","sha256":"01b70bce6a97465def415776c8918cf195d937f4cbca30e84665ee1ac9fd199f"},
{"url":"src/ui/calendar/month.js","sha256":"a19e96ffd6f933338f8f14e737e7f26b56863edf9962d0c695a8d64219321876"},
{"url":"src/ui/calendar/week.js","sha256":"c845666147208104a2f90829b8f4d02395d7e5f9ccb851447cdd542831a37b1e"},
{"url":"src/ui/card.js","sha256":"787bb30a1e15a2660584ecb88185ae7193dee5d55a16534d907193d38a158f05"},
{"url":"src/ui/data-model.js","sha256":"15baf32456a8ca1e7bb7e69fdd02fa0d44f256e34fc588ef2d1fab066f58492e"},
{"url":"src/ui/dialog-date.js","sha256":"a9f63effd0c082c2edbcc8ff4480633110ac04ebc75a13a972b151cf4ab554db"},
{"url":"src/ui/dialog-feedback.js","sha256":"3149f5cf06546929fc63fbbecd74635f57ee1a10d22f0e18614058123ea1f145"},
{"url":"src/ui/dialog-task.js","sha256":"9ff965c098ce31ee22e78fcdcb55183a0ffe47a312f94ce702b54b5f0d5e47ef"},
{"url":"src/ui/dialogs.js","sha256":"b46b9ab9c64cb65833e3777419e854fb55cfef730d0bdc0a162a9f22708cbeb1"},
{"url":"src/ui/download.js","sha256":"e9c792826d773f423cb8e3c048103b3caff4de94c5c45604e5e15d1e39dd73de"},
{"url":"src/ui/exporter.js","sha256":"95cbac91ad1288cb9257f7304ce7a28e5ed9105df720354ad0898ad487450707"},
{"url":"src/ui/firstload.js","sha256":"6bcc08cebc6facb667028b46ba799651cf0743d19c3aaf9e0b88ed300f16ab55"},
{"url":"src/ui/foreign.js","sha256":"b39ea92b9bd6e44ee734db78a61a57e1a3f326b47ccdc372f73d61667e11bc11"},
{"url":"src/ui/header.js","sha256":"5bc96d881388bf0982bf4e38a326d37645a4fb0ebf3620d5f36628b3dadc53ce"},
{"url":"src/ui/import.js","sha256":"6a0be50d3bdf80dc61ebe558e6de824877b65153e0fb0752defbc3e8f785e336"},
{"url":"src/ui/keyboard.js","sha256":"6281607fb8f97355d68dab43b0ab7b2094e4ec9bd6e6a92ce8fbf0bdd1e26205"},
{"url":"src/ui/lead-picker.js","sha256":"fc9a0abfd61144d8f9ac7562d4d72912189236b50d3dc57a0bf4e139e250e8b9"},
{"url":"src/ui/list-model.js","sha256":"e1ef2a5f3ea4ab1c032fca7a4bb63649ce8f44547c6916871c54345170f2e3f9"},
{"url":"src/ui/list.js","sha256":"8a0a78315d2f5b270386c3cfa52e8ffbfe8d4d26ec0ae7fc54c802939fc0b2e0"},
{"url":"src/ui/md-dom.js","sha256":"1730da712384b4ddc7350e7b9d4e85fa90e29841151d269d77b4563b6360cf76"},
{"url":"src/ui/menus.js","sha256":"c167f54564564c63463c39f4e5ce6f25a68f7f0df90399bd9b6ab0459ec7a43b"},
{"url":"src/ui/notices.js","sha256":"5c280b6475d01a418c5c96603188966b1c4f1eb1e48aff13092d6a517ccc62d5"},
{"url":"src/ui/pointer-drag.js","sha256":"2679a5000db7847e138b555ca2407de8025562841083f2211d151575752b742c"},
{"url":"src/ui/preview-banner.js","sha256":"902fd3de28f6dc76c47c00b217a424a9948793aad26e64b6132b5f4535733123"},
{"url":"src/ui/progress.js","sha256":"4b8c082bc24a010504d01720178a6cc687b3d87f48de1207823888eaf40eccfc"},
{"url":"src/ui/project-md.js","sha256":"79e4db303ba5ccc1514476bdc97640cf56be2831ff620a34b5152a7e88c24689"},
{"url":"src/ui/rail-model.js","sha256":"c2f543379372eee43af0ba7f8b9e7fcc835097ecbe952beb9cf53be42ae25e9f"},
{"url":"src/ui/rail.js","sha256":"26d0a3cc59463c792fd1d4188fe0ab8db3c7ef4f2bd5e239fd88a12b1edba4a8"},
{"url":"src/ui/raster.js","sha256":"dcd7b0106b93f685a14d67749de15827db8ddd8963a1469825d178b7efeb8bb6"},
{"url":"src/ui/reminders-model.js","sha256":"0e68e8eb0a48f073e456f1ff45fe8e20060a8d79469a5709142054ac1d392f6d"},
{"url":"src/ui/searchbar.js","sha256":"68faab3068bfea8a8281590f1b78a92116ecf0bdf28f1c744320ae4d4fbf8d5b"},
{"url":"src/ui/select-mode.js","sha256":"fa24e5ac4ec8e7a5de4bfc29e06f8c3fa107ff33d7af7ecc14a25e0b778a725d"},
{"url":"src/ui/select.js","sha256":"dbb1ecae18f0554858c77797f7e3493b3d5d0e63479c6fc15afc864d4fda5c9f"},
{"url":"src/ui/settings/about.js","sha256":"2331fe306cd1e1c782a83bbb50fc5a225b233d6ef753b3e88f053ccea677dac1"},
{"url":"src/ui/settings/appearance.js","sha256":"8b5ed8e89defa575cbe90ade7d5e715d7006d03afe5ba5b30fc00bcad03d6966"},
{"url":"src/ui/settings/data.js","sha256":"c290a3f46425eaf94aa33dd999286d065175adc2ef6f11a5b72fe13eb0449126"},
{"url":"src/ui/settings/dialog.js","sha256":"bd2904f78a8bf8960499d10857d2ac6eb0c02915783dac32900296d6ac5659e0"},
{"url":"src/ui/settings/notifications.js","sha256":"6817e17f38fed82dc9bc036fdf36406d92174ff2b7cd610a362949f14ef2a7bb"},
{"url":"src/ui/settings/particles.js","sha256":"bf70cfe01948be9e8e23211f5f1e82b0e681c7dbf5df147ccd0fdfd750be22a8"},
{"url":"src/ui/settings/shadow-picker.js","sha256":"d74998ed5b5b828b58f75b8c96de4b0c385084215f3837df025e6eb70906d27d"},
{"url":"src/ui/settings/theme-editor.js","sha256":"b494d08cdb8c8bad3906e034a2b3a53458d77b1688920f70ca674a3856049817"},
{"url":"src/ui/settings/theme-model.js","sha256":"6912b3b8d88a9632dd6f19481a3b4ea3cefb63b040525b399e8101b9d47cb86a"},
{"url":"src/ui/shell.js","sha256":"94c1cf9703919fb074935c8a8f558f1d2e2f12937fb7ede49ad79ac2ff8353e4"},
{"url":"src/ui/sort.js","sha256":"c868dd9b6f801154b7d34e297739c8af6d740b3bb487c61bcb31a898cff10791"},
{"url":"src/ui/tabs.js","sha256":"f1c3fdf9d7d488767344b7a98e56c63e7a3a15ad16aa4c1f3e87e9085172fd64"},
{"url":"src/ui/task-model.js","sha256":"6b04b6bece3c60a386e72b621a5753d981346da18cce5f2f0f7e76b126580644"},
{"url":"src/ui/tile-model.js","sha256":"6a97accc37b896e2f5ed04231c43e94ae5f22fa051528c244655ba62ccd0bb05"},
{"url":"src/ui/tiles.js","sha256":"3fc5123c1119da45544b2d2d535363e7a8fdd63a6b8ed5d0e2f2d71da0574f0e"},
{"url":"src/ui/toasts.js","sha256":"a402a7a7be9cc380e38569e37b5930dffe8d284f27a49e8cbc5bcf1125f309a2"},
{"url":"src/ui/toolbar.js","sha256":"247b59d761bc266253d825f0256fd9c78b6986e382046e71f5c6871663f63cbc"},
{"url":"src/ui/update-prompt.js","sha256":"1fc2d36e964bf53fb1ac6c30174e397f6ba686f4f2b66527dea452ddfe54cf36"},
{"url":"src/ui/view.js","sha256":"763a9a4ad535e3b32231250d76e5d0f113582749d6683372da83a3bcfd1ff3bb"},
{"url":"src/version.js","sha256":"c836a332a8f8b01c8239717fb2dc3e5f7ddb594818d32277ba4c37bbb7cfe164"},
{"url":"styles/base.css","sha256":"bae6a57913d7e49cb448757316e2eb2d298e451f6c7649ce1e72566e7b68b307"},
{"url":"styles/calendar.css","sha256":"6d3a9ba77fc756e2ebbc2923341f800c62dca5027418579239ec3c616c3c61f9"},
{"url":"styles/data.css","sha256":"6e5b3da12cb8a6d8c0225c9ba337ef04851d69e81968b9442cd33ce26ec35d9e"},
{"url":"styles/forms.css","sha256":"5fe61eff2f23cf9b6cbae7b16e2de97e4e9880cfb0f43d19dfb8011a4fd52c29"},
{"url":"styles/header.css","sha256":"7fe04ebd6621415291a144f4909108216e9cd81e99c9a579447416c530547857"},
{"url":"styles/layout.css","sha256":"a5bbe16fb3ccb7d246d7b6af93f75ddac005251bafebc7dbd3eb7c08ecb72ac6"},
{"url":"styles/list.css","sha256":"472d27418076ae3038c8bacad8d9b6b6d6208da21061813a16e1384f38c950d6"},
{"url":"styles/overlays.css","sha256":"07a850344492f79ffe9e798a347414279fff966a4d6e991f2694d94d2304aa2a"},
{"url":"styles/preview.css","sha256":"0a5d5c62d29e3fecc2a54c616889ea9129b648c8fe22c6eea2eb3d1695cc7391"},
{"url":"styles/rail.css","sha256":"c84fd3133a792a649e74c26a647d5231b0010ecf0c34f25deee8137448158e7c"},
{"url":"styles/settings.css","sha256":"675131488866e44923427231740faa4e2f2863d9723e705f84812eed7abb0abe"},
{"url":"styles/task.css","sha256":"662d15c0b3762801a74656d0aa0b6d17d5898d87697e68df7284a1923fc441a3"},
{"url":"styles/tokens.css","sha256":"46531f70fd25bf71e4bbe5b04394bdbcbcb9bee096464683adc8441874cc2a6b"},
{"url":"vendor/@fontsource/inter/5.3.0/LICENSE","sha256":"3b0a5fca3d17942cde889069889dedbbbd075e9b599968c82a95f4d944e9b345"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-400-normal.woff2","sha256":"f0bb586459ce8f09b238285040f17e3e9e9538b2c5a7aae0775194e33c36c3c3"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-600-normal.woff2","sha256":"6c2a37f82a676bcd441b735e4e2cda4edb8873a059ab9c362a84f0711f257041"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-800-normal.woff2","sha256":"e84cb164b47aaad63db12da876c341c59f78b6b25f9069dcdea3c1f8ca8b8f9b"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-ext-400-normal.woff2","sha256":"ef572f9187a8be018d9d9c2c6b77c1f6cb2af4199f02fc16c292ea10ab25a2cc"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-ext-600-normal.woff2","sha256":"509fca9c59564f9a846fa69bc647f9b050fc11abf1c9f6f3da71fb2d5ed425bd"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-cyrillic-ext-800-normal.woff2","sha256":"5c3f504d068a53469514175401cb3fe4d210231f44df0ef15d3da5f32d9ff445"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-400-normal.woff2","sha256":"c15ddd00a9927b56f5c655a41f976f79bd848a20cce91fc14227751872a1cc27"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-600-normal.woff2","sha256":"9c5a897f9d9fcfe60d90631d766ae62b4bf1edd76633fa7a4b2f8c87e036789b"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-800-normal.woff2","sha256":"18a6a4a8e29310db74c01b9d85b30e708e0b1fd8d9a2d01a259b82fe4d112422"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-ext-400-normal.woff2","sha256":"eadedd9e13c2582430a9fb1519eb86152fdabb483a6f66d90f8d8a52e977a1b7"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-ext-600-normal.woff2","sha256":"399f94d75aa73403e40e2353e8c0cc75c38f7362a6ca263b3b02d9723157ffe5"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-greek-ext-800-normal.woff2","sha256":"33bc91a610e159df66b874231f4c8f0037ac947fdd1b270cc60a7ee658a2c21f"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-400-normal.woff2","sha256":"8909904ab6c872eb994093482a88a28eca2cd95912d7b6fecd72103b0dc07edc"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-600-normal.woff2","sha256":"f9a06e79cd3a2a20951c0f0e28f66dd0e6d3fda73911d640a2125c8fcb78f21a"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-800-normal.woff2","sha256":"a7d0a50f15d389cad679238466bdb5fc9787aa0715719064ce25abaff042820d"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-ext-400-normal.woff2","sha256":"6744a7f509ebc6ab220a6cd4ea77e898adf014f03d88dcda5d45d8a9feefb4e9"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-ext-600-normal.woff2","sha256":"e4bdf67b0cd15ca9e184509275be95db942195d3cc2b17f6a0452f2adf75d0bf"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-latin-ext-800-normal.woff2","sha256":"eade55593308b9e4916dd7f47826929ce3e40cad85a2b338d56e5fd1e7bf8e5e"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-vietnamese-400-normal.woff2","sha256":"547ad9fdaeb0ae43487f4b8a02e47c36553c0c0cb73c8aa98f93b7b615f6b55d"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-vietnamese-600-normal.woff2","sha256":"1aeb94ae9db052a4a2fe6f3046f928cff1fdbd7abdf870a9a01c13cae6faeba5"},
{"url":"vendor/@fontsource/inter/5.3.0/files/inter-vietnamese-800-normal.woff2","sha256":"37852ffd38e1064bd06a0b95aed12cbb4f248c6f0b5ffcf9c1a4ffc40500b22c"},
{"url":"vendor/@fontsource/share-tech-mono/5.3.0/LICENSE","sha256":"9909bc951ab73dcf212a1675aab327ffafa853c2b8e8d11a066b1bcc57afeefb"},
{"url":"vendor/@fontsource/share-tech-mono/5.3.0/files/share-tech-mono-latin-400-normal.woff2","sha256":"41e6b9f297f7d9a2df2aaa274092f76d2f72711a15ca455f7f4f4f92caf16b72"},
{"url":"vendor/MANIFEST.json","sha256":"203f97894577cbfcc1cca2cf73c976652aa3018496df78f67255b249909246ae"},
{"url":"vendor/fonts/2026-12-05/fonts.css","sha256":"30c8d5a71c2a03ff26618b632dea623b6d444d1a5f2322a1fb68d381ab43a319"},
{"url":"vendor/marked/15.0.12/LICENSE.md","sha256":"8e3a3f82f59a60958f56ca08f445647c32a4733dc7ca6c2c46f6eb898471ab9c"},
{"url":"vendor/marked/15.0.12/lib/marked.esm.js","sha256":"29e25cdf1a06075c90e9885af06ddd23fb22a5424ed23a61dda986c73a8af641"},
{"url":"vendor/marked/15.0.12/marked.min.js","sha256":"3e7e7d7feb3e5d58cb6c804f68ab5c24cc7e5eb6270fd6e5cbb9124739217d0c"},
{"url":"vendor/three/0.149.0/LICENSE","sha256":"852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d"},
{"url":"vendor/three/0.149.0/build/three.min.js","sha256":"8a5f7249903b54d30f79f708699d2fed2d6a1d0741a4cd41377d1f01bb5a2271"},
{"url":"vendor/three/0.149.0/build/three.module.js","sha256":"450d60513f2a2148c9648d89418c5507908455458b191747be2492262791693c"},
{"url":"version-readmes/1.1.md","sha256":"f499398cf8b83074ef6e38b59c3689cf6a30fca5a01e9aaecb8b7592cba0ab60"},
{"url":"version-readmes/1.3.md","sha256":"9684962aee93ce8abfc3c3a38c3bdd44607e37339bf2e979cf7a1abb61fc273c"},
{"url":"version-readmes/1.4.md","sha256":"777a9cccf7f5b9fe35bf0b3c520efb2b99928f5da9ae1a51c9f89ffc0e46e9fa"},
{"url":"version-readmes/1.5.md","sha256":"18b7d0816c7707ddb424865bde8c8e7573b3ade31950c6aeda526c3874b9bd66"},
{"url":"version-readmes/1.6.md","sha256":"144080b1183a66bec68d88a2198df9539627082a506cb6f7ae8798dc84ffb51e"},
{"url":"version-readmes/1.7.md","sha256":"49aab023baabd38e78ec8d3faa16312d70eca2c8f270d8f9e3976a59f24ad580"},
{"url":"version-readmes/1.8.md","sha256":"138579f2757906af3287f26e98f10046054a9956a02db057adc54d30b7029ffb"},
{"url":"version-readmes/1.9.md","sha256":"59ded49694e4411302c6f9185ced987a21d707f72813ac84bdc831802bedec7d"},
{"url":"version-readmes/2.0.md","sha256":"19d486639d8cea57091f059d15b48e71aa9b3d198d680ff9366baaf5861ef772"}
]};
// </mp-precache>

// A hash of the headers the server sends the app (server/lib/headers.mjs). The kept page keeps the headers of its install and
// `build` covers no server file, so a changed policy changes this line, which changes `build`, which reaches every browser.
// tests/unit/sw.test.js fails until it is updated.
var HEADERS = '4c1f96d63cb2e3a8';

// The channel on which a new worker says it is active, to every tab, controlled or not.
var CHANNEL = 'mp-update';

// The headers kept with a file. Content-Encoding and Content-Length are not true of the stored bytes, and a Report-Only policy
// is never kept: CSP_MODE and the edge's settings are not in `build`, so it would outlast its cause.
var KEPT_HEADERS = ['Content-Type', 'Content-Security-Policy', 'X-Content-Type-Options', 'Referrer-Policy', 'Cross-Origin-Opener-Policy', 'Permissions-Policy'];

// Cloudflare's Web Analytics beacon, which the edge injects into HTML, in its three spellings (server/lib/swblock.mjs has the
// same; the unit test compares them).
var BEACON = String.raw`<script\b[^>]*\ssrc=(["'])https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js[^"']*\1[^>]*>\s*<\/script>`;
var BEACON_FORMS = [BEACON, BEACON + '\\r?\\n', '\\r?\\n' + BEACON];

// True once a page asked this worker to take over: an older tab reloads only for a build somebody asked for.
var asked = false;

// The paths of the block's list, made at the first request.
var paths = null;

function hex(buffer) {
  return Array.prototype.map.call(new Uint8Array(buffer), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('');
}

function digest(bytes) {
  return self.crypto.subtle.digest('SHA-256', bytes).then(hex);
}

function at(url) {
  return new URL(url, self.location.href).href;
}

// The form of `bytes` without the beacon whose hash is `want`, or null. What is stored is then byte for byte the stamped file.
function withoutBeacon(bytes, want) {
  // Not latin1: in a browser that is windows-1252 and changes bytes. A file that isn't UTF-8 rejects.
  var text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return BEACON_FORMS.reduce(function (done, form) {
    return done.then(function (found) {
      if (found) return found;
      var out = new TextEncoder().encode(text.replace(new RegExp(form, 'g'), ''));
      return digest(out).then(function (got) { return got === want ? out : null; });
    });
  }, Promise.resolve(null));
}

// The bytes to keep for `entry`: what was delivered, if its hash is the list's; for index.html alone, also what is left of it
// without the beacon. Anything else rejects.
function checked(entry, bytes) {
  return digest(bytes).then(function (got) {
    if (got === entry.sha256) return bytes;
    var bad = new Error('a file of the build does not match its hash');
    if (entry.url !== 'index.html') throw bad;
    return withoutBeacon(bytes, entry.sha256).then(function (found) {
      if (!found) throw bad;
      return found;
    });
  });
}

function download(entry) {
  // The query keeps the request from any cache on the way; the block's own build, so an edge can't answer with another one.
  return fetch(at(entry.url) + '?b=' + PRECACHE.build, { cache: 'reload', credentials: 'omit', redirect: 'error' }).then(function (response) {
    if (!response.ok || response.type !== 'basic') throw new Error('a file of the build was not delivered');
    var headers = new Headers();
    KEPT_HEADERS.forEach(function (name) {
      var value = response.headers.get(name);
      if (value !== null) headers.set(name, value);
    });
    // The page is kept only with an enforced policy, or the policy would be off for as long as the page is kept.
    if (entry.url === 'index.html' && !headers.has('Content-Security-Policy')) throw new Error('the page came without its policy');
    return response.arrayBuffer().then(function (buffer) {
      return checked(entry, new Uint8Array(buffer));
    }).then(function (bytes) {
      return { url: entry.url, bytes: bytes, headers: headers };
    });
  });
}

// Everything is fetched and checked in memory before anything is stored. A failed install never empties a cache it did not
// make: after a rollback the name can be the active worker's own.
function install() {
  if (!PRECACHE) return Promise.reject(new Error('this sw.js was never stamped'));
  var name = PRECACHE.cache;
  return Promise.all(PRECACHE.files.map(download)).then(function (files) {
    return self.caches.has(name).then(function (had) {
      return self.caches.open(name).then(function (cache) {
        return Promise.allSettled(files.map(function (file) {
          return Promise.resolve().then(function () {
            return cache.put(at(file.url), new Response(file.bytes, { status: 200, headers: file.headers }));
          });
        })).then(function (results) {
          var failed = results.find(function (r) { return r.status === 'rejected'; });
          if (!failed) return undefined;
          if (had) throw failed.reason;
          return self.caches.delete(name).then(function () { throw failed.reason; });
        });
      });
    });
  });
}

// Every other mp- cache goes, unless a newer worker is installing or waiting: one of them could be its own, and the next
// activation clears it.
function clearOld() {
  return self.caches.keys().then(function (names) {
    if (self.registration.installing || self.registration.waiting) return undefined;
    var old = names.filter(function (name) { return name.indexOf('mp-') === 0 && name !== PRECACHE.cache; });
    return Promise.all(old.map(function (name) { return self.caches.delete(name); }));
  });
}

function announce() {
  if (typeof BroadcastChannel !== 'function') return;
  var channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ type: 'mp-activated', build: PRECACHE.build, asked: asked });
  channel.close();
}

self.addEventListener('install', function (event) {
  event.waitUntil(install());
});

self.addEventListener('activate', function (event) {
  if (!PRECACHE) return;
  // A cache that can't be deleted now is deleted at a later activation; the tabs are told either way.
  event.waitUntil(clearOld().catch(function () {}).then(announce));
});

self.addEventListener('message', function (event) {
  var data = event.data;
  if (!data) return;
  if (data.type === 'mp-skip-waiting') {
    // Frozen: v1.7.2's src/boot/classic.js posts it.
    asked = true;
    event.waitUntil(self.skipWaiting());
  } else if (data.type === 'mp-build' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ type: 'mp-build', build: PRECACHE ? PRECACHE.build : null });
  }
});

// A request left alone gets no respondWith: the browser does what it would without a worker.
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (!PRECACHE || request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  var path = url.pathname;
  // Network only: the version check, the worker itself, the API and classic.
  if (path === '/version.json' || path === '/sw.js' || path === '/v1' || path.indexOf('/v1/') === 0 || path.indexOf('/api/') === 0) return;
  if (request.mode === 'navigate') {
    if (path === '/') path = '/index.html';
  } else if (url.search !== '') {
    return;
  }
  if (!paths) paths = new Set(PRECACHE.files.map(function (file) { return new URL(file.url, self.location.href).pathname; }));
  if (!paths.has(path)) return;
  // caches.match and not caches.open: after a retire nothing may make the cache again.
  event.respondWith(self.caches.match(url.origin + path, { cacheName: PRECACHE.cache }).catch(function () {}).then(function (hit) {
    return hit || fetch(request);
  }));
});
