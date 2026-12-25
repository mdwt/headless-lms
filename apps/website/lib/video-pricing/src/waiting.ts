import { PARAM_NAMES } from "./state";

export const WAIT_FOR_ADDRESS = `(function(names){var query=new URLSearchParams(location.search);if(names.some(function(name){return query.has(name)}))document.currentScript.parentElement.dataset.waiting=""})(${JSON.stringify(PARAM_NAMES)})`;
