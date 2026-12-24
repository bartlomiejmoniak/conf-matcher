/** Chrome and Edge only: after an update, hands the browser the new list if marking was switched on. */
import { venues } from './data';
import { knownPages } from './identify';
import { applyRules, isMarking } from './recognise';

chrome.runtime.onInstalled.addListener(() => {
  void isMarking().then((on) => (on ? applyRules(knownPages(venues)) : undefined));
});
