'use strict';
// Canned answers so the whole app can be tried without a Gemini API key.

const ANSWERS = {
  money: {
    quick: 'Two thousand five hundred Naira.',
    normal: 'I can see three notes: two one thousand Naira notes and one five hundred Naira note. The total is two thousand five hundred Naira.',
    full: 'I can see three Naira notes laid flat. The first is a one thousand Naira note. The second is also a one thousand Naira note, the redesigned blue version. The third is a five hundred Naira note. Total: two thousand five hundred Naira.'
  },
  text: {
    quick: 'A receipt from a supermarket, total eight thousand two hundred Naira.',
    normal: 'This is a supermarket receipt dated 5 December 2026. It lists four items: rice, groundnut oil, sugar and bread. The total is eight thousand two hundred Naira, paid by transfer.',
    full: 'Supermarket receipt. Date: 5 December 2026. Items: Rice, 5 kilograms, five thousand Naira. Groundnut oil, 1 litre, two thousand Naira. Sugar, 500 grams, seven hundred Naira. Bread, five hundred Naira. Total: eight thousand two hundred Naira. Payment method: transfer. Thank you for shopping with us.'
  },
  medicine: {
    quick: 'Paracetamol 500 milligrams, expires March 2027.',
    normal: 'Paracetamol 500 milligram tablets. Take two tablets three times daily after food. Expires March 2027.',
    full: 'Paracetamol tablets, 500 milligrams each, pack of 12. Directions: adults, take two tablets three times daily after food. Do not take more than 8 tablets in 24 hours. Keep out of reach of children. Store below 30 degrees. Batch number PC2611. Manufactured September 2026. Expires March 2027, so it has not expired.'
  },
  scene: {
    quick: 'A sitting room with a sofa ahead and a door on your right.',
    normal: 'You are in a sitting room. A brown sofa is about two steps ahead. There is a low table in front of it with a cup on it. The door is on your right.',
    full: 'You are in a sitting room. About two steps ahead is a brown three-seater sofa with two cushions. In front of it is a low wooden table, about knee height, with a white cup near the edge closest to you. On your right, roughly three steps away, is a door that is half open. On your left is a window with blue curtains, and a standing fan below it. The floor is clear between you and the sofa.'
  }
};

const UNSURE = 'I am not sure. The notes are overlapping and one value is hidden. Please spread the notes out flat and take another photo.';

// A few sample answers in Pidgin and Yoruba (Count Money only), so the language switch can be demoed without a key.
const LANG_ANSWERS = {
  pcm: {
    money: {
      quick: 'Na two thousand naira be dis.',
      normal: 'I see two notes: two one thousand naira notes. Everything na two thousand naira.'
    },
    unsure: 'I no sure. One note dey hide under the other one. Abeg spread the notes flat make you snap am again.'
  },
  yo: {
    money: {
      quick: 'Ẹgbẹ̀rún méjì náírà ni.',
      normal: 'Mo rí owó bébà méjì, ẹgbẹ̀rún kan náírà ni ọ̀kọ̀ọ̀kan. Àpapọ̀ rẹ̀ jẹ́ ẹgbẹ̀rún méjì náírà.'
    },
    unsure: 'Kò dá mi lójú. Owó kan bò ìkejì mọ́lẹ̀. Jọ̀wọ́ tẹ́ àwọn owó náà sílẹ̀ dáadáa kí o sì ya fọ́tò mìíràn.'
  }
};

function mockAnswer({ mode = 'scene', detail = 'normal', question = '', forceUnsure = false, language = 'en' } = {}) {
  const lang = LANG_ANSWERS[language];
  if (forceUnsure) return { status: 'unsure', spoken: lang ? lang.unsure : UNSURE };
  if (lang && lang[mode] && !(question && question.trim())) {
    return { status: 'ok', spoken: lang[mode][detail] || lang[mode].normal };
  }
  const byMode = ANSWERS[mode] || ANSWERS.scene;
  if (question && question.trim()) {
    return { status: 'ok', spoken: `Demo mode answer to "${question.trim().slice(0, 120)}": in the live app, Sabi Eye looks at the same photo again to answer this.` };
  }
  return { status: 'ok', spoken: byMode[detail] || byMode.normal };
}

module.exports = { mockAnswer, ANSWERS, UNSURE, LANG_ANSWERS };
