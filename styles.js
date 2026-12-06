/*
 * ✏️ 선생님이 직접 고칠 수 있는 파일입니다.
 *
 * - 스타일을 추가하려면 { ... } 한 덩어리를 복사해서 붙여 넣고 내용을 바꾸세요.
 * - id   : 영어/숫자로 된 겹치지 않는 이름
 * - emoji: 버튼에 보이는 그림 문자
 * - name : 버튼 제목 (결과 사진 아래에도 찍혀요)
 * - desc : 버튼의 짧은 설명
 * - color: 버튼 배경색
 * - prompt: AI에게 보내는 영어 설명 (영어가 결과가 더 좋아요)
 */
window.PHOTO_STYLES = [
  {
    id: 'animation3d',
    emoji: '🎬',
    name: '3D 애니메이션',
    desc: '극장 애니메이션 주인공처럼',
    color: '#FFD34E',
    prompt:
      'a high-quality 3D animated family-movie character render: soft cinematic lighting, big expressive eyes, smooth stylized skin, and a colorful, cheerful background',
  },
  {
    id: 'webtoon',
    emoji: '📱',
    name: '웹툰',
    desc: '웹툰 주인공처럼',
    color: '#7FD3F7',
    prompt:
      'a Korean webtoon-style digital illustration: clean line art, cel shading, bright colors, sparkling eyes, and a soft pastel background',
  },
  {
    id: 'watercolor',
    emoji: '🎨',
    name: '동화책 수채화',
    desc: '그림책 속 한 장면처럼',
    color: '#B9E4A8',
    prompt:
      "a gentle children's picture-book watercolor illustration: soft brush textures, warm colors, paper grain, and a dreamy storybook background",
  },
  {
    id: 'joseon',
    emoji: '👑',
    name: '조선시대 초상화',
    desc: '한복 입은 옛날 초상화',
    color: '#F2C9A0',
    prompt:
      'a traditional Korean Joseon-dynasty portrait painting on aged hanji paper: dress each person in elegant traditional hanbok, muted mineral-pigment colors, fine ink outlines, plain background',
  },
  {
    id: 'astronaut',
    emoji: '🚀',
    name: '우주비행사',
    desc: '우주정거장에 간 나',
    color: '#B6B3F5',
    prompt:
      'a cinematic illustration of each person as an astronaut in a white spacesuit with no helmet so the face is fully visible, floating inside a space station with Earth and stars visible through a large window',
  },
  {
    id: 'superhero',
    emoji: '🦸',
    name: '슈퍼히어로',
    desc: '나만의 히어로 변신',
    color: '#FF9B85',
    prompt:
      'a comic-book illustration of each person as an original superhero with a colorful costume and cape (no existing characters, symbols or logos), confident heroic pose, dynamic city skyline background',
  },
  {
    id: 'idol',
    emoji: '🎤',
    name: '아이돌',
    desc: '무대 위 K-팝 스타',
    color: '#F6C1FF',
    prompt:
      'a glamorous K-pop idol concert poster: each person as an original K-pop idol (not any real celebrity) in a stylish, modest, age-appropriate stage outfit, performing on a sparkling concert stage with colorful spotlights, glitter and light sticks in the crowd',
  },
  {
    id: 'taekwondo',
    emoji: '🥋',
    name: '태권도',
    desc: '멋진 태권도 선수',
    color: '#CFE6FF',
    prompt:
      'a dynamic sports illustration of each person as a taekwondo athlete wearing a crisp white dobok uniform with a black belt, in a powerful taekwondo stance inside a bright dojang with wooden floor and mats, energetic motion lines',
  },
  {
    id: 'clay',
    emoji: '🧸',
    name: '클레이 인형',
    desc: '말랑말랑 점토 인형',
    color: '#FFB8D9',
    prompt:
      'a handmade claymation scene: each person as a plasticine figure with visible fingerprint texture, a cute miniature set, and soft studio lighting',
  },
  {
    id: 'pixel',
    emoji: '👾',
    name: '픽셀 게임',
    desc: '레트로 게임 캐릭터',
    color: '#9EE6D4',
    prompt:
      'retro 16-bit pixel art: each person as a pixel-art game character with crisp square pixels, a limited vibrant color palette, and a pixel-art game-world background',
  },
];

/* 모든 스타일에 공통으로 붙는 지시문입니다. (얼굴 유지 + 학교에 어울리는 결과) */
window.PROMPT_RULES = [
  "Keep every person clearly recognizable as themselves: preserve each person's face shape, facial features, skin tone, hairstyle, glasses, expression and pose.",
  'Keep the same number of people and the same overall composition. Do not add or remove people.',
  'The result must be wholesome, friendly and appropriate for an elementary school.',
  'Do not add any text, letters, logos or watermarks.',
].join(' ');

/*
 * 🖼️ 인쇄 전 "꾸미기" 배경 테마
 * 기본 배경은 assets/frames/ 폴더에 미리 만들어 들어 있어요 (AI 호출 없음).
 * 선생님 설정의 "+ 더 만들기"를 누르면 AI가 같은 테마로 새 배경을 그려 이 아이패드에 추가합니다.
 * - prompt: 가장자리에 그릴 장식 (영어)
 */
window.FRAME_THEMES = [
  { id: 'blossom', emoji: '🌸', name: '벚꽃 봄', color: '#FFD6E2',
    prompt: 'pink cherry blossom branches, drifting petals, little songbirds and pastel spring flowers' },
  { id: 'ocean', emoji: '🌊', name: '여름 바다', color: '#BFE8FF',
    prompt: 'sparkling turquoise waves, seashells, starfish, palm leaves, a smiling sun and tiny tropical fish' },
  { id: 'autumn', emoji: '🍁', name: '가을 숲', color: '#FFD9AE',
    prompt: 'red and golden maple leaves, acorns, cute mushrooms and a cozy autumn forest' },
  { id: 'snow', emoji: '❄️', name: '겨울 눈꽃', color: '#DCEBFF',
    prompt: 'sparkling snowflakes, cute snowmen, knitted mittens and soft snowy hills' },
  { id: 'space', emoji: '🪐', name: '우주 별빛', color: '#CFC8FF',
    prompt: 'colorful planets, twinkling stars, comets, a little rocket and a deep blue galaxy' },
  { id: 'party', emoji: '🎈', name: '무지개 파티', color: '#FFE89E',
    prompt: 'rainbows, colorful balloons, confetti, streamers and party stars' },
  { id: 'christmas', emoji: '🎄', name: '크리스마스', color: '#CDEFCB',
    prompt: 'Christmas trees, holly leaves, red ribbons, gift boxes, candy canes and twinkling lights' },
  { id: 'school', emoji: '✏️', name: '우리 학교', color: '#FFF1B8',
    prompt: "cute crayon doodles of pencils, notebooks, rulers, stars, hearts and a little school building, drawn like children's crayon art on paper" },
];

/* 모든 꾸미기 배경에 공통으로 붙는 지시문 (가운데는 사진이 올라가므로 비워 두기) */
window.FRAME_RULES = [
  'Arrange the decorations mainly along the four edges and corners like a festive border.',
  'Keep the large central area calm and simple with a soft, light background, because a photo will be placed over the center.',
  'Cute, colorful, high-quality illustration that children will love, wholesome and cheerful.',
  'Absolutely no text, letters, numbers, logos, watermarks or people.',
].join(' ');

/*
 * ⭐ 꾸미기 스티커
 * - STICKER_PACKS: 스티커 팩. 기본 스티커는 assets/ 폴더에 미리 만들어 들어 있어요 (AI 호출 없음).
 *   선생님 설정의 "+ 더 만들기"를 누르면 AI가 prompts를 번갈아 써서 9개씩 더 그려 이 아이패드에 보관합니다.
 * - STICKER_EMOJIS / STICKER_WORDS: AI 없이 바로 쓰는 기본 스티커 (무료)
 */
window.STICKER_PACKS = [
  { id: 'sweets', emoji: '🍰', name: '달콤 간식', prompts: [
    'smiling desserts and snacks with happy faces - a strawberry, a donut, an ice cream cone, a cupcake, a macaron, a lollipop, a pudding, a cookie and a slice of watermelon',
    'smiling treats with happy faces - a slice of strawberry cake, a cup of bubble tea, a croissant, a cotton candy, a pancake stack, a pair of cherries, a chocolate bar, a peach and a popsicle',
  ] },
  { id: 'sparkle', emoji: '✨', name: '반짝 장식', prompts: [
    'glittery decorations - a shiny gold star, a pink heart, a satin ribbon bow, a tiny crown, a rainbow, a gemstone, a butterfly, a flower and a shooting star',
    'glittery decorations - a crescent moon, a four-leaf clover, a bunch of balloons, a music note, a magic wand, a soap bubble, a smiling sun, a fluffy cloud and a pearl',
  ] },
  { id: 'school', emoji: '🎒', name: '학교 생활', prompts: [
    'school supplies with happy faces - a pencil, a notebook, a backpack, a ruler, a crayon, a gold medal, a trophy, an apple and a globe',
    'school life items with happy faces - a paint palette, a soccer ball, a stack of books, a pencil case, a calculator, a microscope, a magnifying glass, an alarm clock and a pair of safety scissors',
  ] },
  { id: 'winter', emoji: '⛄', name: '겨울 축제', prompts: [
    'cozy winter holiday items - a smiling snowman, a gingerbread cookie, knitted mittens, a little Christmas tree, a gift box, a candy cane, a baby reindeer, a snowflake and a cup of hot cocoa',
    'cozy winter items - a penguin chick in earmuffs, a knitted beanie, a snow globe, an ice skate, a polar bear cub, a wooden sled, a star ornament, a golden bell and a candle',
  ] },
];

window.STICKER_RULES = [
  'A sticker sheet of exactly 9 separate die-cut stickers on a fully transparent background, arranged in a neat 3x3 grid',
  'with exactly one sticker centered in each cell and wide empty transparent gaps between neighboring stickers.',
  'Stickers must never touch, overlap or be grouped together; each listed item is its own sticker.',
  'Each sticker has a thick clean white outline.',
  'Every design is original, not from any existing game, anime, movie or brand.',
  "Cute, colorful, glossy children's sticker style. No text, no letters, no background scenery, no frame.",
].join(' ');

window.STICKER_EMOJIS = [
  '⭐', '🌟', '✨', '💖', '💕', '❤️', '🧡', '💛', '💚', '💙', '💜', '🎀', '👑', '🌈', '☀️', '🌙', '☁️', '🌸',
  '🌷', '🌻', '🍀', '🦋', '🐰', '🐻', '🐱', '🐶', '🦄', '🐥', '🐧', '🐼', '🦊', '🐹', '🍓', '🍒', '🍰', '🧁',
  '🍭', '🍦', '🎈', '🎉', '🎁', '🎵', '🎨', '⚽', '🏆', '🥇', '📚', '✏️', '🚀', '🪐', '💎', '😎', '😍', '🥳', '👍', '✌️',
];

window.STICKER_WORDS = ['최고!', '사랑해', '짱!', '행복해', '멋져!', '화이팅!', '우리 반 ♥', '고마워', '축하해!', 'BEST', 'LOVE', '2026'];
