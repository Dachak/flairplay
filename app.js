// Nom de l'application : seul endroit à modifier pour le renommer
const APP_NAME = 'Flair Play';
const APP_SLUG = 'flair-play'; // utilisé pour les noms de fichiers exportés
let KEY = null; // clé de stockage de la ligue ouverte
const POS = ['Attaquant','Défenseur','Gardien'];
// Échelle de cotes : chaque lettre a une valeur numérique utilisée pour équilibrer les équipes
const COTES = [['A',12],['B+',11],['B-',10],['C+',9],['C-',8],['D+',7],['D-',6],['E+',5],['E-',4],['F+',3],['F',2],['F-',1],['G',0]];
// Catalogue fixe : 10 forces et 10 faiblesses, chacune avec un ID et un nom uniques
// Catalogue unique de 10 traits : chacun peut servir de force ou de faiblesse
const TRAITS = [
  {id:'T01', nom:'Vitesse'}, {id:'T02', nom:'Patinage'}, {id:'T03', nom:'Tir'},
  {id:'T04', nom:'Lecture du jeu'}, {id:'T05', nom:'Passe'}, {id:'T06', nom:'Physique'},
  {id:'T07', nom:'Positionnement'}, {id:'T08', nom:'Sang-froid'}, {id:'T09', nom:'Communication'},
  {id:'T10', nom:'Discipline'}
];
let LIGUE_CIBLE = 'F'; // niveau cible de la ligue ouverte
const cv = c => { const x = COTES.find(([l])=>l===c); return x ? x[1] : 0; };
const numToLetter = x => COTES.reduce((best,c)=> Math.abs(c[1]-x*1.2) < Math.abs(best[1]-x*1.2) ? c : best)[0];
const NEED = {'Attaquant':6,'Défenseur':4,'Gardien':1};

// Modèle : joueur = {id,name,ratings:{Attaquant:7,Gardien:4},forces[],faiblesses[]}
// Équipe = tableau de {id, role}
let S = { players:[], traits:[], A:[], B:[], names:{A:'Équipe A',B:'Équipe B'}, events:[], score:{A:0,B:0} };
let editingId = null;
let formSel = {forces:[], faiblesses:[]}; // ids sélectionnés dans le formulaire
function renderTraitPickers(){
  ['forces','faiblesses'].forEach(k => {
    const sel = formSel[k];
    const list = S.traits;
    $('pick-'+k).innerHTML = list.length
      ? list.map(t => `<span class="chip ${sel.includes(t.id)?'on':''}" onclick="toggleTrait('${k}','${t.id}')">${esc(t.nom)}</span>`).join('')
      : '<span class="muted">Aucune pour l\'instant : ajoute-en une ci-dessous.</span>';
  });
}
window.toggleTrait = (k, id) => {
  const a = formSel[k]; const i = a.indexOf(id);
  if(i >= 0) a.splice(i,1); else a.push(id);
  renderTraitPickers();
};
window.addTrait = k => {
  const inp = $('new-'+k); const nom = inp.value.trim(); if(!nom) return;
  const id = ensureTrait(nom);
  if(!formSel[k].includes(id)) formSel[k].push(id);
  inp.value = ''; save(); renderTraitPickers();
};
let pending = null;
let finishArmed = null; // confirmation en deux clics pour terminer un match
let histEdit = null;    // id du match terminé en cours de modification (onglet Match)
let sortMode = 'nom';
let statutView = 'Régulier';
// Joueurs existants sans statut = réguliers
const statutOf = p => p.statut === 'Remplaçant' ? 'Remplaçant' : 'Régulier';
const isPresent = id => !!(S.presence && S.presence[id]); // absent par défaut
window.setStatutView = v => { statutView = v; renderPlayers(); };

/* ---------- stockage + migration de l'ancien format ---------- */
function load(){
  try{ const d = JSON.parse(localStorage.getItem(KEY)); if(d) Object.assign(S, d); }catch(e){}
  S.players = [];                    // les joueurs viennent de la base (voir loadLeaguePlayers)
  S.traits = TRAITS; // catalogue fixe de 10 traits
  S.presence = S.presence || {};
  S.matches = S.matches || [];
}
// Stockage local : présences, matchs, équipes et score seulement (pas les joueurs)
function save(){
  try{ const { players, ...rest } = S; localStorage.setItem(KEY, JSON.stringify(rest)); }catch(e){}
  // Équipes de la saison actives : les équipes s'enregistrent par saveEquipes() seulement
  if(teamsReady && currentSeance && isStaff() && !modeSaison()) saveTeamsDb();
}
// Équipes partagées : chargées depuis la séance, enregistrées dans la base
let teamsReady = false, teamsTimer = null;
function loadTeamsFromSeance(){
  const e = currentSeance?.equipes || {};
  S.A = Array.isArray(e.A) ? e.A : []; S.B = Array.isArray(e.B) ? e.B : [];
  S.names = { A: e.names?.A || 'Équipe A', B: e.names?.B || 'Équipe B' };
  teamsReady = !!currentSeance;
  syncEquipes();
}
// perso : équipes changées pour ce match seulement (vue « Équipes du jour », mode « équipes de la saison »)
function saveTeamsDb(perso){
  clearTimeout(teamsTimer);
  const seance = currentSeance;
  const equipes = () => ({ A: S.A, B: S.B, names: S.names, ...(perso ? { perso: true } : {}) });
  if(perso) seance.equipes = equipes(); // tout de suite : l'affichage suit les changements
  teamsTimer = setTimeout(async () => {
    const e = equipes();
    const { error } = await sb.from('seances').update({ equipes: e }).eq('id', seance.id);
    if(error) say('seance-msg', 'Équipes non enregistrées : ' + error.message, false);
    else seance.equipes = e;
  }, 400);
}
// Changement d'équipes par le staff (échange, retrait, génération…) : enregistré au bon endroit
function saveEquipes(){
  if(!modeSaison()) return save();
  try{ const { players, ...rest } = S; localStorage.setItem(KEY, JSON.stringify(rest)); }catch(e){}
  if(!isStaff()) return;
  if(vueEquipes === 'saison') return enregistrerEquipesSaisonPlusTard();
  if(currentSeance) saveTeamsDb(true);
}

/* ---------- Équipes de la saison (v24) ---------- */
// Case « Garder les mêmes équipes toute la saison » (décochée par défaut). Cochée, chaque match part des
// équipes de la saison : un régulier absent laisse sa place, un remplaçant confirmé la prend. Le staff peut
// changer les équipes d'un match seulement (seances.equipes.perso) ; le match suivant repart de la saison.
const EQ_VIDE = () => ({ A: [], B: [], names: { A: 'Équipe A', B: 'Équipe B' } });
let EQS = { actif: false, actif_depuis: null, equipes: EQ_VIDE(), existe: false };
let vueEquipes = 'match';   // 'match' (Équipes du jour) ou 'saison' (Équipes de la saison, staff)
let eqsTimer = null;
const modeSaison = () => !!(currentSaison && EQS.actif);
function normEq(e){
  const x = JSON.parse(JSON.stringify(e || {}));
  return { A: Array.isArray(x.A) ? x.A : [], B: Array.isArray(x.B) ? x.B : [],
    names: { A: (x.names && x.names.A) || 'Équipe A', B: (x.names && x.names.B) || 'Équipe B' } };
}
async function chargerEquipesSaison(){
  EQS = { actif: false, actif_depuis: null, equipes: EQ_VIDE(), existe: false };
  vueEquipes = 'match';
  if(!currentSaison) return;
  const { data, error } = await sb.from('saison_equipes').select('actif,actif_depuis,equipes').eq('saison_id', currentSaison.id).maybeSingle();
  if(error || !data) return; // aucune ligne : mode désactivé
  EQS = { actif: !!data.actif, actif_depuis: data.actif_depuis, equipes: normEq(data.equipes), existe: true };
}
async function enregistrerEquipesSaison(){
  clearTimeout(eqsTimer);
  if(!currentSaison || !isStaff()) return false;
  const { data, error } = await sb.from('saison_equipes')
    .upsert({ saison_id: currentSaison.id, actif: EQS.actif, equipes: EQS.equipes })
    .select('actif,actif_depuis').single();
  if(error){ say('swap-msg', 'Équipes de la saison non enregistrées : ' + error.message, false); return false; }
  EQS.existe = true; EQS.actif_depuis = data.actif_depuis;
  return true;
}
function enregistrerEquipesSaisonPlusTard(){
  clearTimeout(eqsTimer);
  eqsTimer = setTimeout(() => enregistrerEquipesSaison(), 400);
}
// Équipe de la saison d'un joueur ('A', 'B' ou null), seulement quand le mode est actif
const equipeDe = pid => !modeSaison() ? null
  : EQS.equipes.A.some(e => e.id === pid) ? 'A' : EQS.equipes.B.some(e => e.id === pid) ? 'B' : null;
const nomEquipe = k => (EQS.equipes.names && EQS.equipes.names[k]) || ('Équipe ' + k);
// Places de l'alignement de la saison : une place fixée est gardée ; une place manquante prend la première
// libre, dans l'ordre de la liste ; null = en surplus. Aucune cote : même résultat pour tous.
function placesSaison(liste){
  const occ = { Attaquant: new Set(), 'Défenseur': new Set(), Gardien: new Set() };
  const res = liste.map(e => ({ id: e.id, role: e.role, slot: e.slot }));
  res.forEach(e => {
    if(!occ[e.role]){ e.slot = null; return; }
    if(Number.isInteger(e.slot) && e.slot >= 0 && e.slot < CAP[e.role] && !occ[e.role].has(e.slot)) occ[e.role].add(e.slot);
    else if(e.slot !== null) e.slot = undefined;
  });
  res.forEach(e => {
    if(e.slot !== undefined) return;
    let s = 0; while(s < CAP[e.role] && occ[e.role].has(s)) s++;
    if(s < CAP[e.role]){ e.slot = s; occ[e.role].add(s); } else e.slot = null;
  });
  return res;
}
// Équipes d'un match à partir de celles de la saison (fonction pure, sans cote) :
// 1. les joueurs de l'alignement qui sont confirmés gardent leur place ; un absent laisse sa place vacante ;
// 2. les places vacantes sont remplies (gardien, puis défense, puis attaque), d'abord par les joueurs en surplus
//    confirmés de la même équipe, puis par les autres joueurs confirmés (remplaçants) dans l'ordre de leur
//    confirmation, toujours dans l'équipe qui a le plus de places vacantes. Un joueur qui ne joue que ce poste passe en premier.
// joueurs : [{ id, name, ratings }] (les clés de ratings donnent les postes) ; estPresent(id) ; confirmeLe(id) : date ou ''
function equipesDuMatch(saison, joueurs, estPresent, confirmeLe){
  const parId = new Map(joueurs.map(p => [p.id, p]));
  const poses = id => { const p = parId.get(id); return p ? POS.filter(x => p.ratings && p.ratings[x] !== undefined) : []; };
  const ordre = (x, y) => String(confirmeLe(x) || '~').localeCompare(String(confirmeLe(y) || '~'))
    || String(parId.get(x).name || '').localeCompare(String(parId.get(y).name || ''), 'fr') || (x < y ? -1 : 1);
  const choisir = (ids, role) => ids.find(id => { const ps = poses(id); return ps.length === 1 && ps[0] === role; })
    || ids.find(id => poses(id).includes(role));
  const res = { A: [], B: [] }, vac = { A: [], B: [] }, surplus = { A: [], B: [] }, pris = new Set();
  ['A', 'B'].forEach(k => {
    placesSaison(((saison && saison[k]) || []).filter(e => parId.has(e.id) && !pris.has(e.id) && poses(e.id).includes(e.role))).forEach(e => {
      pris.add(e.id);
      if(e.slot === null){ if(estPresent(e.id)) surplus[k].push(e); return; }
      if(estPresent(e.id)) res[k].push({ id: e.id, role: e.role, slot: e.slot });
      else vac[k].push({ role: e.role, slot: e.slot, absent: e.id });
    });
    // Places jamais occupées dans l'alignement de la saison : vacantes aussi
    POS.forEach(role => { for(let s = 0; s < CAP[role]; s++){
      if(!res[k].some(e => e.role === role && e.slot === s) && !vac[k].some(v => v.role === role && v.slot === s)) vac[k].push({ role, slot: s, absent: null });
    } });
  });
  const ORDRE_POSTES = ['Gardien', 'Défenseur', 'Attaquant'];
  const trierVac = k => vac[k].sort((x, y) => ORDRE_POSTES.indexOf(x.role) - ORDRE_POSTES.indexOf(y.role) || x.slot - y.slot);
  // 2a. Surplus de la même équipe
  ['A', 'B'].forEach(k => {
    const ids = surplus[k].map(e => e.id).sort(ordre);
    trierVac(k).slice().forEach(v => {
      const id = ids.find(i => surplus[k].find(e => e.id === i).role === v.role) || choisir(ids, v.role);
      if(!id) return;
      ids.splice(ids.indexOf(id), 1);
      res[k].push({ id, role: v.role, slot: v.slot });
      vac[k].splice(vac[k].indexOf(v), 1);
    });
    ids.forEach(id => res[k].push({ id, role: surplus[k].find(e => e.id === id).role, slot: null }));
  });
  // 2b. Autres joueurs confirmés, dans l'ordre de confirmation
  const pool = joueurs.map(p => p.id).filter(id => !pris.has(id) && estPresent(id)).sort(ordre);
  ORDRE_POSTES.forEach(role => {
    for(;;){
      const equipes = ['A', 'B'].filter(k => vac[k].some(v => v.role === role));
      if(!equipes.length) break;
      const id = choisir(pool, role);
      if(!id) break;
      const k = equipes.length === 2 && vac.B.length > vac.A.length ? 'B' : equipes[0];
      const v = trierVac(k).find(x => x.role === role);
      pool.splice(pool.indexOf(id), 1);
      res[k].push({ id, role, slot: v.slot });
      vac[k].splice(vac[k].indexOf(v), 1);
    }
  });
  return { A: res.A, B: res.B, vacants: vac };
}
// Met S.A / S.B / S.names à jour selon la vue (mode « équipes de la saison » seulement)
function syncEquipes(){
  if(!modeSaison()){ vueEquipes = 'match'; return; }
  if(vueEquipes === 'saison'){ S.A = EQS.equipes.A; S.B = EQS.equipes.B; S.names = EQS.equipes.names; return; }
  S.names = { ...EQS.equipes.names };
  const e = currentSeance && currentSeance.equipes;
  if(e && e.perso){
    const garde = x => pById(x.id) && isPresent(x.id);
    S.A = (e.A || []).filter(garde); S.B = (e.B || []).filter(garde);
    return;
  }
  if(!currentSeance){ S.A = []; S.B = []; return; }
  const r = equipesDuMatch(EQS.equipes, S.players, id => isPresent(id), id => (S.presRow && S.presRow[id] && S.presRow[id].repondu_at) || '');
  S.A = r.A; S.B = r.B;
}
// Place vacante d'un match : nom du joueur de la saison qui l'occupe d'habitude (absent)
function absentDeLaPlace(key, role, slot){
  if(!modeSaison() || vueEquipes !== 'match') return '';
  const e = placesSaison(EQS.equipes[key] || []).find(x => x.role === role && x.slot === slot);
  if(!e || S.A.some(x => x.id === e.id) || S.B.some(x => x.id === e.id)) return '';
  const p = pById(e.id);
  return p ? p.name : '';
}
window.basculerModeSaison = async on => {
  if(!isStaff() || !currentSaison) return;
  if(on && !EQS.equipes.A.length && !EQS.equipes.B.length){
    // Point de départ : les équipes du match affiché, sans les remplaçants
    const reg = x => { const p = pById(x.id); return p && statutOf(p) === 'Régulier'; };
    EQS.equipes = { A: S.A.filter(reg).map(x => ({ ...x })), B: S.B.filter(reg).map(x => ({ ...x })), names: { ...S.names } };
  }
  EQS.actif = on;
  if(!await enregistrerEquipesSaison()){ EQS.actif = !on; renderTeams(); return; }
  swapSel = null;
  vueEquipes = on && !EQS.equipes.A.length && !EQS.equipes.B.length ? 'saison' : 'match';
  if(!on) loadTeamsFromSeance();
  renderTeams(); renderMatch(); renderPlayers(); renderReponse();
  say('swap-msg', on ? 'Équipes de la saison activées : chaque match part de ces équipes.' : 'Les équipes sont de nouveau faites à chaque match.', true);
};
window.vueEquipesChoisir = v => { if(!modeSaison() || !isStaff()) return; vueEquipes = v; swapSel = null; renderTeams(); };
window.revenirEquipesSaison = async () => {
  if(!isStaff() || !currentSeance) return;
  clearTimeout(teamsTimer);
  const equipes = { A: [], B: [], names: { ...EQS.equipes.names }, perso: false };
  const { error } = await sb.from('seances').update({ equipes }).eq('id', currentSeance.id);
  if(error) return say('swap-msg', 'Erreur : ' + error.message, false);
  currentSeance.equipes = equipes; swapSel = null;
  renderTeams(); renderMatch();
};
window.changerNomEquipe = (key, v) => {
  if(!isStaff()) return;
  S.names[key] = v.trim() || (key === 'A' ? 'Équipe A' : 'Équipe B');
  if(modeSaison()){ EQS.equipes.names[key] = S.names[key]; enregistrerEquipesSaisonPlusTard(); }
  else save();
  renderMatch(); renderTeams();
};
async function refreshTeamsFromDb(){
  if(currentSeance){
    const { data } = await sb.from('seances').select('equipes').eq('id', currentSeance.id).maybeSingle();
    if(data) currentSeance.equipes = data.equipes || { A: [], B: [] };
    await chargerEquipesSaison(); // un autre membre du staff a pu les changer
    loadTeamsFromSeance();
  }
  renderTeams();
}
// Seul le staff modifie les équipes
function peutModifierEquipes(){
  if(isStaff()) return true;
  say('swap-msg', 'Seul le capitaine ou un assistant peut modifier les équipes.', false);
  return false;
}
function newUuid(){
  if(window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
// Rafraîchit la ligue ouverte : badge des demandes et liste des joueurs
async function refreshLeague(){
  if(!currentLeague || !sb) return;
  updateAccessBadge();
  paRafraichir();
  if(!$('tab-joueurs').classList.contains('hidden') && await loadLeaguePlayers()) renderPlayers();
  if(!$('tab-presences').classList.contains('hidden')){ await loadSeancePresences(); renderPresences(); }
  if(!$('tab-match').classList.contains('hidden')){ await loadCurrentMatch(); renderMatch(); }
}
function isAdmin(){ return !!(currentLeague && currentLeague.role === 'admin'); }
// Staff = admin de la ligue ou sous-admin (présences, matchs, équipes, accès limité)
function isStaff(){ return !!(currentLeague && (currentLeague.role === 'admin' || currentLeague.role === 'sous_admin')); }
// Cotes, forces et faiblesses : visibles seulement par le capitaine, les assistants et le super admin (règle aussi imposée par la base, v19)
function voitCotes(){ return isStaff() || isSuperAdmin; }
// Numéro de chandail (v25) : propre à la ligue, vu par tous les membres. null si aucun.
function numeroOf(id){
  const p = pById(id) || (S.ligue || []).find(x => x.id === id);
  return p && p.numero != null ? p.numero : null;
}
function numHTML(n){ return n == null ? '' : `<span class="num-chandail">#${n}</span>`; }
// Remet les équipes en cohérence avec les joueurs chargés
function applyTeamsFix(){
  const fix = arr => (arr||[]).map(x => typeof x==='string' ? {id:x, role:firstRole(x)} : x).filter(x=>pById(x.id));
  S.A = fix(S.A); S.B = fix(S.B);
  [S.A, S.B].forEach(arr => arr.forEach(e => { const p = pById(e.id); if(p && p.ratings[e.role] === undefined) e.role = posesOf(p)[0]; }));
}
// Charge les joueurs de la saison affichée : fiche (nom, sexe), évaluation propre à la ligue
// (gardée d'une saison à l'autre) et statut propre à la saison (saison_membres, v23).
// S.ligue : tous les joueurs de la ligue (noms des stats, ajout à la saison)
async function loadLeaguePlayers(){
  if(!currentSaison){ S.players = []; S.ligue = []; applyTeamsFix(); return true; }
  if(!voitCotes()){
    // Joueur : liste sans aucune évaluation. Les positions sont gardées comme clés, sans cote (valeur null).
    const [r1, r2] = await Promise.all([
      sb.rpc('joueurs_de_la_saison', { p_saison: currentSaison.id }),
      sb.rpc('joueurs_de_la_ligue', { p_league: currentLeague.id })
    ]);
    if(r1.error){ say('lp-msg', 'Erreur de chargement des joueurs : ' + r1.error.message, false); return false; }
    S.players = (r1.data || []).map(r => ({
      id: r.player_id, name: r.name, sexe: r.sexe, statut: r.statut,
      ratings: Object.fromEntries((r.positions || []).map(pos => [pos, null])), forces: [], faiblesses: [],
      createdAt: new Date(r.created_at).getTime(), userId: null, role: r.role, numero: r.numero ?? null
    }));
    S.ligue = (r2.data || []).map(r => ({ id: r.player_id, name: r.name, numero: r.numero ?? null }));
    applyTeamsFix();
    $('lp-msg').textContent = '';
    return true;
  }
  const [r1, r2] = await Promise.all([
    // « * » : le numéro de chandail (v25) est lu s'il existe, sans erreur avant l'exécution de la v25
    sb.from('league_players')
      .select('*, players(name, sexe, created_at, user_id)')
      .eq('league_id', currentLeague.id),
    sb.from('saison_membres').select('player_id,statut').eq('saison_id', currentSaison.id)
  ]);
  const error = r1.error || r2.error;
  if(error){ say('lp-msg', 'Erreur de chargement des joueurs : ' + error.message, false); return false; }
  const statuts = new Map((r2.data || []).map(m => [m.player_id, m.statut]));
  S.ligue = r1.data.filter(r => r.players).map(r => ({
    id: r.player_id, name: r.players.name, sexe: r.players.sexe, statut: statuts.get(r.player_id) || null,
    ratings: r.ratings || {}, forces: r.forces || [], faiblesses: r.faiblesses || [],
    createdAt: new Date(r.players.created_at).getTime(), userId: r.players.user_id, numero: r.numero ?? null
  }));
  S.players = S.ligue.filter(p => p.statut);
  const { data: mem } = await sb.from('league_members').select('user_id,role').eq('league_id', currentLeague.id);
  const roleByUser = new Map((mem || []).map(m => [m.user_id, m.role]));
  S.ligue.forEach(p => { p.role = roleByUser.get(p.userId) || 'player'; });
  if((isStaff() || isSuperAdmin) && S.players.length){
    const { data: cts } = await sb.from('player_contacts').select('player_id,telephone,courriel,urgence_nom,urgence_tel').in('player_id', S.players.map(p => p.id));
    (cts || []).forEach(c => { const p = S.players.find(x => x.id === c.player_id); if(p) p.contacts = c; });
  }
  applyTeamsFix();
  $('lp-msg').textContent = '';
  return true;
}

/* ---------- Saisons (v23) ---------- */
// Chaque saison a son effectif, ses matchs, ses stats et ses paiements. À chaque ouverture de la ligue,
// on arrive sur la saison en cours ; une autre saison choisie reste affichée pendant la visite seulement.
let saisonsLigue = [];     // saisons de la ligue, la plus récente en premier
let currentSaison = null;  // saison affichée
const saisonTerminee = s => !!(s && s.date_fin < aujourdhui());
const nomSaison = s => s ? s.nom + (saisonTerminee(s) ? ' (terminée)' : '') : '';
async function chargerSaisons(garder){
  const { data, error } = await sb.from('saisons').select('id,nom,date_debut,date_fin,publiee')
    .eq('league_id', currentLeague.id).order('date_debut', { ascending: false });
  if(error) say('lp-msg', 'Erreur de chargement des saisons : ' + error.message, false);
  saisonsLigue = data || [];
  const id = garder && saisonsLigue.some(s => s.id === garder) ? garder : saisonParDefaut(saisonsLigue);
  currentSaison = saisonsLigue.find(s => s.id === id) || null;
  rendreSelecteurSaison();
}
function rendreSelecteurSaison(){
  const box = $('lg-saison-box');
  box.classList.toggle('hidden', !saisonsLigue.length);
  const plusieurs = saisonsLigue.length > 1;
  $('lg-saison').classList.toggle('hidden', !plusieurs);
  $('lg-saison-nom').classList.toggle('hidden', plusieurs);
  $('lg-saison-nom').textContent = nomSaison(currentSaison);
  $('lg-saison').innerHTML = saisonsLigue.map(s => `<option value="${s.id}"${currentSaison && s.id === currentSaison.id ? ' selected' : ''}>${esc(nomSaison(s))}</option>`).join('');
  $('lg-saison-dates').textContent = currentSaison ? `${fmtJour(currentSaison.date_debut)} au ${fmtJour(currentSaison.date_fin)}` : '';
}
window.choisirSaison = async id => {
  if(currentSaison && id === currentSaison.id) return;
  if(!paQuitterOk()){ rendreSelecteurSaison(); return; }
  currentSaison = saisonsLigue.find(s => s.id === id) || currentSaison;
  await rechargerSaison();
};
// Recharge tout ce qui dépend de la saison, puis l'onglet affiché
async function rechargerSaison(){
  rendreSelecteurSaison();
  swapSel = null; pending = null; finishArmed = null; histEdit = null; confirmDel = null;
  if(PA){ PA.saisonId = currentSaison ? currentSaison.id : null; PA.ouvert = null; PA.rappel = null; PA.pjOuvert = null; PA.toutOuvert = false; PA.refReglages = ''; }
  $('player-list').innerHTML = '<div class="card muted">Chargement…</div>';
  closeForm(); fermerAjoutSaison();
  await loadLeaguePlayers();
  await chargerEquipesSaison();
  await loadSeances();
  loadTeamsFromSeance();
  await loadSeancePresences();
  await loadCurrentMatch();
  await loadFinishedMatches();
  renderPlayers(); renderPresences(); renderTeams(); renderMatch();
  if(!$('tab-stats').classList.contains('hidden')) renderStats();
  if(!$('tab-paiements').classList.contains('hidden') || (!$('tab-gestion').classList.contains('hidden') && geSous === 'reglages')) await paCharger();
  if(!$('tab-gestion').classList.contains('hidden') && geSous !== 'reglages'){ loadLinks(); loadRequests(); }
}
// Ancien format (fichier JSON exporté) -> format actuel
function normalizePlayer(p){
  const ratings = {...(p.ratings||{})};
  if(p.pos) ratings[p.pos] = p.rating ?? ratings[p.pos];
  Object.keys(ratings).forEach(k => { if(typeof ratings[k]==='number') ratings[k] = numToLetter(ratings[k]); });
  return { name: p.name, sexe: p.sexe || null, statut: p.statut === 'Remplaçant' ? 'Remplaçant' : 'Régulier',
           ratings, forces: toIds(p.forces||[]), faiblesses: toIds(p.faiblesses||[]) };
}

/* ---------- utilitaires ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pById = id => S.players.find(p => p.id === id);
const posesOf = p => POS.filter(x => p.ratings[x] !== undefined);
const firstRole = id => { const p = pById(id); return p ? posesOf(p)[0] : null; };
const splitList = s => s.split(',').map(x => x.trim()).filter(Boolean);
// Catalogue unique : chaque force/faiblesse a un ID unique et un nom unique
const traitName = id => { const t = (S.traits||[]).find(x=>x.id===id); return t ? t.nom : id; };
function ensureTrait(nom){
  S.traits = S.traits || [];
  const found = S.traits.find(t => t.nom.toLowerCase() === nom.toLowerCase());
  if(found) return found.id;
  const t = { id:'T'+Date.now().toString(36)+Math.random().toString(36).slice(2,6), nom };
  S.traits.push(t); return t.id;
}
// Accepte des noms (saisie) ou des IDs déjà existants, sans doublons
function toIds(arr){
  return (arr||[]).map(x => {
    const t = TRAITS.find(t => t.id===x || t.nom.toLowerCase()===String(x).toLowerCase());
    return t ? t.id : null; // hors catalogue = ignoré
  }).filter((v,i,a) => v && a.indexOf(v)===i);
}
const fmt = n => Number(n).toLocaleString('fr-CA',{maximumFractionDigits:1});
const sortEntries = arr => [...arr].sort((a,b)=> POS.indexOf(a.role)-POS.indexOf(b.role) || cv(pById(b.id).ratings[b.role])-cv(pById(a.id).ratings[a.role]));

/* ---------- navigation ---------- */
// Icônes SVG (tracés inspirés de Feather Icons, licence MIT), insérées dans chaque élément [data-ico]
const ICONES = {
  joueurs: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  presences: '<polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  equipes: '<path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7m0-18H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7m0-18v18"/>',
  match: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  stats: '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  paiements: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  gestion: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  acces: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  ligues: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  fiche: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  route: '<polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/><line x1="8" y1="2" x2="8" y2="18"/><line x1="16" y1="6" x2="16" y2="22"/>',
  courriel: '<path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>',
  lune: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sortir: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  menu: '<line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/>',
  fermer: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'
};
document.querySelectorAll('[data-ico]').forEach(el => {
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[el.dataset.ico] || ''}</svg>`;
});
// Thème : sombre par défaut, clair au choix. Gardé sur l'appareil ; index.html l'applique dès le chargement.
const THEME_KEY = 'flair-play-theme';
function afficherTheme(){
  const clair = document.documentElement.dataset.theme === 'light';
  $('btn-theme').setAttribute('aria-checked', String(!clair));
  document.querySelector('meta[name="theme-color"]').content = clair ? '#eef5fb' : '#0b1420';
}
window.changerTheme = () => {
  const clair = document.documentElement.dataset.theme !== 'light';
  if(clair) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
  try{ localStorage.setItem(THEME_KEY, clair ? 'light' : 'dark'); }catch(e){}
  afficherTheme();
};
afficherTheme();
// Menu : tiroir sur mobile (bouton ☰), toujours visible sur grand écran (CSS)
// Navigation (onglets, menu) : on repart en haut de la page
function hautDePage(){ window.scrollTo({ top: 0, behavior: 'instant' }); }
window.toggleMenu = open => { document.body.classList.toggle('menu-ouvert', !!open); };
document.addEventListener('keydown', e => { if(e.key === 'Escape') toggleMenu(false); });
window.menuGo = dest => {
  toggleMenu(false);
  if(typeof paQuitterOk === 'function' && !paQuitterOk()) return; // modifications de saison non enregistrées
  hautDePage();
  if(dest === 'home') showHome();
  else if(dest === 'fiche') showMyFiche();
  else if(dest === 'roadmap') showRoadmap();
  else if(dest === 'contact') showContact();
  else if(dest === 'out') signOut();
};
// Onglets de la ligue : barre du bas (mobile) et menu latéral (grand écran) partagent data-tab
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { toggleMenu(false); showTab(b.dataset.tab); hautDePage(); });
function showTab(t){
  if(typeof paQuitterOk === 'function' && !paQuitterOk()) return; // modifications de saison non enregistrées
  if(t !== 'roadmap') setDeepLink(t);
  vueEquipes = 'match'; swapSel = null; // « Équipes de la saison » : vue du staff, quittée en changeant d'onglet
  if(t !== 'gestion' && PA && PA.vue === 'reglages') PA.vue = 'suivi'; // brouillon abandonné en quittant Gestion
  ['joueurs','presences','equipes','match','stats','paiements','gestion'].forEach(x => $('tab-'+x).classList.toggle('hidden', x!==t));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab===t));
  document.querySelector('.lg-card').classList.toggle('hidden', t==='roadmap'); // pas de carte ligue sur la feuille de route
  $('pa-alerte').classList.toggle('hors-onglet', t==='roadmap' || t==='paiements');
  if(t==='roadmap') renderSugg();
  if(t==='joueurs' && currentLeague && currentSaison) loadLeaguePlayers().then(ok => { if(ok) renderPlayers(); });
  if(t==='stats') loadFinishedMatches().then(renderStats);
  if(t==='presences') loadSeancePresences().then(() => renderPresences());
  if(t==='equipes') loadSeancePresences().then(() => refreshTeamsFromDb());
  // Match : recharge aussi les équipes et le match en cours (ils ont pu être faits sur un autre appareil)
  if(t==='match') Promise.all([loadFinishedMatches(), refreshTeamsFromDb().then(loadCurrentMatch)]).then(renderMatch);
  if(t==='gestion') geAfficher();
  if(t==='paiements' && PA){ $('tab-paiements').append($('pa-zone')); PA.vue = 'suivi'; paCharger(); }
}

// Gestion (staff) : Accès, et Réglages (ligue et saison de paiements, capitaine seulement)
let geSous = null;
function geAfficher(){
  const admin = isAdmin();
  geSous = admin ? (geSous || 'acces') : 'acces';
  $('ge-onglets').classList.toggle('hidden', !admin);
  $('ge-o-reglages').classList.toggle('on', geSous === 'reglages');
  $('ge-o-acces').classList.toggle('on', geSous === 'acces');
  $('ge-reglages').classList.toggle('hidden', geSous !== 'reglages');
  $('ge-acces').classList.toggle('hidden', geSous !== 'acces');
  setDeepLink(geSous === 'reglages' ? 'gestion-reglages' : 'gestion');
  if(geSous === 'reglages' && PA){
    $('ge-reglages').append($('pa-zone'));
    PA.vue = 'reglages'; PA.ouvert = null; PA.rappel = null; PA.pjOuvert = null; PA.toutOuvert = false;
    paCharger();
  } else { loadLinks(); loadRequests(); }
}
window.geOnglet = o => {
  if(o === geSous) return;
  if(typeof paQuitterOk === 'function' && !paQuitterOk()) return; // modifications de saison non enregistrées
  if(PA && PA.vue === 'reglages') PA.vue = 'suivi';
  geSous = o; geAfficher(); hautDePage();
};

/* ---------- formulaire joueur ---------- */
function buildPosForm(){
  $('f-positions').innerHTML = `<div class="posrow" style="border-bottom:none;padding-bottom:2px"><span class="muted" style="flex:1;font-weight:700">Positions</span><span class="muted" style="width:96px;font-weight:700">Cote</span></div>` + POS.map(pos => `
    <div class="posrow">
      <label><input type="checkbox" id="chk-${pos}" onchange="togglePos('${pos}')"> ${pos}</label>
      <div id="box-${pos}" class="cote-box hidden"><select id="r-${pos}">${COTES.map(([l])=>`<option value="${l}">${l}</option>`).join('')}</select></div>
    </div>`).join('');
}
window.togglePos = pos => {
  const on = $('chk-'+pos).checked;
  $('box-'+pos).classList.toggle('hidden', !on);
  if(on) $('r-'+pos).value = LIGUE_CIBLE;
};
function setPosForm(ratings){
  POS.forEach(pos => {
    const on = ratings[pos] !== undefined;
    $('chk-'+pos).checked = on;
    $('box-'+pos).classList.toggle('hidden', !on);
    $('r-'+pos).value = on ? ratings[pos] : LIGUE_CIBLE;
  });
}
function resetForm(){
  editingId = null;
  formSel = {forces:[], faiblesses:[]};
  renderTraitPickers();
  $('f-name').value=''; $('f-sexe').value='Homme'; $('f-statut').value=''; $('f-numero').value=''; $('f-forces').value=''; $('f-faiblesses').value='';
  setIdentiteVerrouillee(false);
  setPosForm({});
  if($('f-ligue-box')) $('f-ligue-box').classList.add('hidden');
  confirmLigue = null;
  $('form-title').textContent='Ajouter un joueur';
  $('f-save').textContent='Ajouter';
}
// Joueur avec compte : son nom et son sexe lui appartiennent (modifiables seulement dans « Ma fiche »)
function setIdentiteVerrouillee(on){
  $('f-name').disabled = on;
  $('f-sexe').disabled = on;
  $('f-compte-note').classList.toggle('hidden', !on);
}
function showForm(open){
  $('form-card').classList.toggle('hidden', !open);
  $('add-row').classList.toggle('hidden', open);
}
function closeForm(){ resetForm(); showForm(false); }
window.openForm = () => { resetForm(); showForm(true); };
$('f-cancel').onclick = closeForm;
$('f-save').onclick = async () => {
  if(!isStaff()) return;
  const name = $('f-name').value.trim();
  if(!name){ $('f-name').focus(); return; }
  if(!$('f-statut').value){ $('f-msg').textContent = 'Choisis le statut du joueur (Régulier ou Remplaçant) avant d\'enregistrer.'; $('f-statut').focus(); return; }
  const ratings = {};
  POS.forEach(pos => { if($('chk-'+pos).checked) ratings[pos] = $('r-'+pos).value; });
  if(!Object.keys(ratings).length){ $('f-msg').textContent = 'Coche au moins une position avant d’enregistrer.'; return; }
  const numTxt = $('f-numero').value.trim();
  const numero = numTxt === '' ? null : Number(numTxt);
  if(numero !== null && !(Number.isInteger(numero) && numero >= 0 && numero <= 99)){
    $('f-msg').textContent = 'Le numéro de chandail doit être un nombre entier de 0 à 99, ou rester vide.'; $('f-numero').focus(); return;
  }
  const sexe = $('f-sexe').value, statut = $('f-statut').value;
  const forces = [...formSel.forces], faiblesses = [...formSel.faiblesses];
  $('f-msg').textContent = 'Enregistrement…';
  let err = null;
  if(!currentSaison){ $('f-msg').textContent = 'Aucune saison : crée d’abord une saison (Gestion › Réglages).'; return; }
  // Numéro (v25) : envoyé seulement s'il change, pour ne pas bloquer l'enregistrement avant l'exécution de la v25
  const avecNumero = o => (editingId ? (pById(editingId)?.numero ?? null) : null) === numero ? o : { ...o, numero };
  if(editingId){
    // identité (nom, sexe) dans la fiche ; évaluation (cotes, forces, faiblesses) et numéro dans la ligue ; statut dans la saison
    // Joueur avec compte : la fiche de base n'est pas touchée, seulement l'évaluation dans la ligue
    if(!pById(editingId)?.userId) ({ error: err } = await sb.from('players').update({ name, sexe }).eq('id', editingId));
    if(!err) ({ error: err } = await sb.from('league_players').update(avecNumero({ ratings, forces, faiblesses }))
      .eq('league_id', currentLeague.id).eq('player_id', editingId));
    if(!err && statut !== statutOf(pById(editingId))) ({ error: err } = await sb.from('saison_membres').update({ statut })
      .eq('saison_id', currentSaison.id).eq('player_id', editingId));
  } else {
    const pid = newUuid();
    ({ error: err } = await sb.from('players').insert({ id: pid, name, sexe, ratings, forces, faiblesses }));
    if(!err) ({ error: err } = await sb.from('league_players').insert(avecNumero({ league_id: currentLeague.id, player_id: pid, statut, ratings, forces, faiblesses })));
    if(!err) ({ error: err } = await sb.from('saison_membres').insert({ saison_id: currentSaison.id, player_id: pid, statut }));
  }
  if(err){ $('f-msg').textContent = 'Erreur : ' + err.message; return; }
  $('f-msg').textContent = '';
  await loadLeaguePlayers();
  closeForm(); renderPlayers(); renderTeams();
};
window.editPlayer = id => {
  const p = pById(id); if(!p) return;
  editingId = id;
  $('f-name').value = p.name;
  $('f-sexe').value = p.sexe || 'Homme';
  setIdentiteVerrouillee(!!p.userId);
  $('f-statut').value = statutOf(p);
  $('f-numero').value = p.numero ?? '';
  formSel = {forces:[...p.forces], faiblesses:[...p.faiblesses]};
  renderTraitPickers();
  setPosForm(p.ratings);
  $('form-title').textContent='Modifier le joueur';
  $('f-save').textContent='Enregistrer';
  $('f-cancel').classList.remove('hidden');
  // Retirer de la ligue : capitaine seulement (retire aussi l'accès et toutes les saisons)
  $('f-ligue-box').classList.toggle('hidden', !isAdmin() || p.role === 'admin');
  $('f-retirer-ligue').textContent = 'Retirer de la ligue';
  confirmLigue = null;
  showForm(true);
  $('form-card').scrollIntoView({behavior:'smooth',block:'start'});
};
// Retirer de la saison (staff) : le joueur reste dans la ligue, avec ses cotes et ses autres saisons.
// Impossible dans une saison terminée (refusé aussi par la base).
let confirmDel = null;
const peutRetirerDeSaison = p => isStaff() && currentSaison && !saisonTerminee(currentSaison)
  && (isAdmin() || (p.role !== 'admin' && p.role !== 'sous_admin'));
window.deletePlayer = async id => {
  const p = pById(id); if(!p || !peutRetirerDeSaison(p)) return;
  if(confirmDel !== id){
    confirmDel = id; renderPlayers();
    setTimeout(() => { if(confirmDel===id){ confirmDel=null; renderPlayers(); } }, 4000);
    return;
  }
  confirmDel = null;
  const { error } = await sb.from('saison_membres').delete().eq('saison_id', currentSaison.id).eq('player_id', id);
  if(error){ say('lp-msg', 'Erreur : ' + error.message, false); return; }
  S.A = S.A.filter(x=>x.id!==id); S.B = S.B.filter(x=>x.id!==id);
  save(); await loadLeaguePlayers(); renderPlayers(); renderTeams();
  say('lp-msg', `${p.name} est retiré de la saison « ${currentSaison.nom} ». Il reste dans la ligue.`, true);
};
// Retirer de la ligue (capitaine, depuis la fiche du joueur) : retire l'accès et toutes ses saisons
let confirmLigue = null;
window.retirerDeLaLigue = async () => {
  const id = editingId, p = pById(id); if(!p || !isAdmin()) return;
  if(confirmLigue !== id){
    confirmLigue = id; $('f-retirer-ligue').textContent = 'Confirmer le retrait de la ligue';
    setTimeout(() => { if(confirmLigue === id){ confirmLigue = null; if($('f-retirer-ligue')) $('f-retirer-ligue').textContent = 'Retirer de la ligue'; } }, 4000);
    return;
  }
  confirmLigue = null;
  if(!confirm(`Retirer ${p.name} de la ligue « ${currentLeague.name} » ?\n\nIl perd l’accès à la ligue et sort de toutes ses saisons. Ses buts et ses paiements restent dans l’historique.`)) return;
  const { error } = await sb.from('league_players').delete().eq('league_id', currentLeague.id).eq('player_id', id);
  if(error){ $('f-msg').textContent = 'Erreur : ' + error.message; return; }
  S.A = S.A.filter(x=>x.id!==id); S.B = S.B.filter(x=>x.id!==id);
  closeForm(); save(); await loadLeaguePlayers(); renderPlayers(); renderTeams();
  say('lp-msg', `${p.name} est retiré de la ligue.`, true);
};
// Ajouter à la saison un joueur de la ligue qui n'y est pas (staff)
const joueursHorsSaisonAffichee = () => (S.ligue || []).filter(p => !p.statut).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
window.ouvrirAjoutSaison = open => {
  const autres = joueursHorsSaisonAffichee();
  if(!autres.length) open = false; // aucun joueur de la ligue à ajouter : ni formulaire ni bouton
  $('as-box').classList.toggle('hidden', !open);
  $('btn-ajout-saison').classList.toggle('hidden', !!open || !autres.length);
  majZoneAjoutSaison();
  if(!open) return;
  $('as-liste').innerHTML = autres.map(p => `<label class="as-ligne"><input type="checkbox" value="${p.id}"><span>${esc(p.name)}</span>
    <select aria-label="Statut de ${esc(p.name)}"><option value="Régulier">Régulier</option><option value="Remplaçant">Remplaçant</option></select></label>`).join('');
  $('as-titre').textContent = `Ajouter à la saison « ${currentSaison ? currentSaison.nom : ''} »`;
  $('as-msg').textContent = '';
};
// Zone cachée quand elle n'a rien à montrer (sinon sa marge négative colle le tri au bouton « + Ajouter un joueur »)
function majZoneAjoutSaison(){
  $('as-zone').classList.toggle('hidden', !isStaff() || ($('as-box').classList.contains('hidden') && $('btn-ajout-saison').classList.contains('hidden')));
}
function fermerAjoutSaison(){ if($('as-box')) ouvrirAjoutSaison(false); }
window.ajouterASaison = async () => {
  if(!isStaff() || !currentSaison) return;
  const rows = [...document.querySelectorAll('#as-liste .as-ligne')].filter(l => l.querySelector('input').checked)
    .map(l => ({ saison_id: currentSaison.id, player_id: l.querySelector('input').value, statut: l.querySelector('select').value }));
  if(!rows.length) return say('as-msg', 'Coche au moins un joueur.', false);
  const { error } = await sb.from('saison_membres').insert(rows);
  if(error) return say('as-msg', 'Erreur : ' + error.message, false);
  ouvrirAjoutSaison(false);
  await loadLeaguePlayers(); renderPlayers(); renderTeams();
  say('lp-msg', `${rows.length} joueur${rows.length > 1 ? 's' : ''} ajouté${rows.length > 1 ? 's' : ''} à la saison.`, true);
};
function sortPlayers(arr){
  const POSR = {'Défenseur':0,'Attaquant':1,'Gardien':2};
  const avg = p => { const v = posesOf(p).map(x=>cv(p.ratings[x])); return v.reduce((s,n)=>s+n,0)/v.length; };
  const primary = p => Math.min(...posesOf(p).map(x=>POSR[x]));
  const multi = p => posesOf(p).length > 1 ? 1 : 0; // joueurs multi-positions en bordure de bloc
  const sexRank = p => p.sexe==='Femme' ? 0 : p.sexe==='Homme' ? 1 : 2;
  const goalie = p => p.ratings.Gardien !== undefined ? 1 : 0; // gardiens en dernier dans leur groupe
  const byName = (a,b) => a.name.localeCompare(b.name,'fr');
  const cmp = {
    nom: (a,b) => byName(a,b),
    cote_asc: (a,b) => avg(a)-avg(b) || byName(a,b),
    cote_desc: (a,b) => avg(b)-avg(a) || byName(a,b),
    date: (a,b) => (b.createdAt||0)-(a.createdAt||0) || byName(a,b),
    sexe: (a,b) => sexRank(a)-sexRank(b) || goalie(a)-goalie(b) || byName(a,b),
    position: (a,b) => primary(a)-primary(b) || multi(a)-multi(b) || sexRank(a)-sexRank(b) || byName(a,b)
  };
  return arr.sort(cmp[sortMode] || cmp.nom);
}
function renderPlayers(){
  // « + Ajouter un joueur de la ligue à cette saison » : seulement s'il reste des joueurs de la ligue hors de la saison
  if($('as-box') && $('as-box').classList.contains('hidden')){ $('btn-ajout-saison').classList.toggle('hidden', !joueursHorsSaisonAffichee().length); majZoneAjoutSaison(); }
  const nReg = S.players.filter(p=>statutOf(p)==='Régulier').length;
  const nRem = S.players.filter(p=>statutOf(p)==='Remplaçant').length;
  $('seg-reg').textContent = 'Réguliers (' + nReg + ')';
  $('seg-rem').textContent = 'Remplaçants (' + nRem + ')';
  $('seg-reg').classList.toggle('on', statutView==='Régulier');
  $('seg-rem').classList.toggle('on', statutView==='Remplaçant');
  const list = sortPlayers(S.players.filter(p => statutOf(p) === statutView));
  $('player-list').innerHTML = list.length ? list.map(p => `
    <div class="card ${p.sexe==='Femme'?'femme':p.sexe==='Homme'?'homme':''} ${p.ratings.Gardien!==undefined?'gardien':''} ${statutOf(p)==='Remplaçant'?'remp':''}">
      <div style="font-size:18px;font-weight:700;margin-bottom:6px">${esc(p.name)} ${numHTML(p.numero)} ${p.sexe?`<span class="pill">${p.sexe}</span>`:''} ${statutOf(p)==='Remplaçant'?'<span class="pill">Remplaçant</span>':''} ${equipeDe(p.id) ? `<span class="pill pill-equipe" title="Équipe de la saison">${esc(nomEquipe(equipeDe(p.id)))}</span>` : ''} ${p.role==='admin'?'<span class="pill role-cap">Capitaine</span>':p.role==='sous_admin'?'<span class="pill role-ass">Assistant</span>':''}</div>
      <div>${posesOf(p).map(pos=>`<span class="pill">${pos}${p.ratings[pos] ? ` <b>${p.ratings[pos]}</b>` : ''}</span>`).join('')}</div>
      <div style="margin-top:8px">
        ${p.forces.map(f=>`<span class="tag f">＋ ${esc(traitName(f))}</span>`).join('')}
        ${p.faiblesses.map(f=>`<span class="tag w">－ ${esc(traitName(f))}</span>`).join('')}
      </div>
      ${(isStaff() || isSuperAdmin) && p.contacts ? `<div class="muted" style="font-size:14px;margin-top:10px;border-top:1px solid var(--line);padding-top:8px">
        ${p.contacts.telephone ? '☎ ' + esc(p.contacts.telephone) + '<br>' : ''}${p.contacts.courriel ? '✉ ' + esc(p.contacts.courriel) + '<br>' : ''}
        Urgence : ${esc(p.contacts.urgence_nom || '—')}${p.contacts.urgence_tel ? ' · ' + esc(p.contacts.urgence_tel) : ''}</div>` : ''}
      <div class="actions">
        ${isAdmin() && p.userId ? `<button class="small ${p.role === 'sous_admin' ? 'btn-jaune-contour' : 'btn-jaune'}" onclick="toggleSousAdmin('${p.id}', ${p.role === 'sous_admin'})">${p.role === 'sous_admin' ? 'Retirer Assistant' : 'Nommer Assistant'}</button>` : ''}
        ${isStaff() ? `<button class="small btn-edit" onclick="editPlayer('${p.id}')">Modifier</button>` : ''}
        ${peutRetirerDeSaison(p) ? `<button class="small btn-del ${confirmDel===p.id?'confirm':''}" onclick="deletePlayer('${p.id}')">${confirmDel===p.id ? 'Confirmer le retrait' : 'Retirer de la saison'}</button>` : ''}
      </div>
    </div>`).join('')
    : '<div class="card muted">Aucun joueur. Ajoute ton premier joueur ci-dessus.</div>';
}

/* ---------- équilibrage par rôle ---------- */
function sumArr(a){ return a.reduce((s,x)=>s+x,0); }
function lineScore(A,B){
  const vals = (arr,role) => arr.filter(e=>e.role===role).map(e=>cv(pById(e.id).ratings[role])).sort((x,y)=>y-x);
  const tot = arr => sumArr(arr.map(e=>cv(pById(e.id).ratings[e.role])));
  const a=vals(A,'Attaquant'), b=vals(B,'Attaquant'), d=vals(A,'Défenseur'), f=vals(B,'Défenseur');
  return Math.abs(sumArr(a.slice(0,3))-sumArr(b.slice(0,3))) + Math.abs(sumArr(a.slice(3,6))-sumArr(b.slice(3,6)))
       + Math.abs(sumArr(d.slice(0,2))-sumArr(f.slice(0,2))) + Math.abs(sumArr(d.slice(2,4))-sumArr(f.slice(2,4)))
       + 0.1*Math.abs(tot(A)-tot(B));
}
function improve(A,B){
  let best = lineScore(A,B), improved = true, guard = 0;
  while(improved && guard++ < 30){
    improved = false;
    ['Attaquant','Défenseur'].forEach(role => {
      for(let i=0;i<A.length;i++){ if(A[i].role!==role) continue;
        for(let j=0;j<B.length;j++){ if(B[j].role!==role) continue;
          [A[i],B[j]] = [B[j],A[i]];
          const sc = lineScore(A,B);
          if(sc < best - 1e-9){ best = sc; improved = true; }
          else { [A[i],B[j]] = [B[j],A[i]]; }
        }
      }
    });
  }
}
// Équipes de la saison : tous les réguliers, présents ou non ; ceux en trop vont « En surplus »
const candidatsEquipes = () => vueEquipes === 'saison' ? S.players.filter(p => statutOf(p) === 'Régulier') : S.players.filter(p => isPresent(p.id));
function autoBalance(){
  const A=[], B=[], used = new Set();
  const saison = vueEquipes === 'saison', cands0 = candidatsEquipes();
  // Gardiens d'abord (rare), puis défenseurs, puis attaquants
  ['Gardien','Défenseur','Attaquant'].forEach(pos => {
    const cands = cands0
      .filter(p => p.ratings[pos]!==undefined && !used.has(p.id))
      .sort((x,y)=> cv(y.ratings[pos])-cv(x.ratings[pos]))
      .slice(0, saison && pos === 'Attaquant' ? undefined : NEED[pos]*2);
    cands.forEach((p,i) => {
      const round = Math.floor(i/2), k = i%2;
      const toA = (round%2===0) ? k===0 : k===1; // serpentin
      (toA?A:B).push({id:p.id, role:pos});
      used.add(p.id);
    });
  });
  improve(A,B);
  if(saison){
    // Réguliers restants : dans l'équipe qui a le moins de joueurs, à leur premier poste
    cands0.filter(p => !used.has(p.id) && posesOf(p).length).forEach(p => (A.length <= B.length ? A : B).push({ id: p.id, role: posesOf(p)[0] }));
    EQS.equipes.A = A; EQS.equipes.B = B;
  }
  S.A=A; S.B=B;
  saveEquipes(); renderTeams();
}
$('gen').onclick = () => {
  if(!peutModifierEquipes()) return;
  const cands = candidatsEquipes();
  const warns = POS.filter(pos => cands.filter(p=>p.ratings[pos]!==undefined).length < NEED[pos]*2)
    .map(pos => `${pos} : ${cands.filter(p=>p.ratings[pos]!==undefined).length}/${NEED[pos]*2} ${vueEquipes === 'saison' ? 'réguliers' : 'disponibles'}`);
  $('gen-warn').innerHTML = warns.length
    ? `<div class="warn">Pas assez de joueurs pour une équipe complète (${warns.join(' · ')}).</div>` : '';
  autoBalance();
};
window.moveTo = (id, team) => {
  if(!peutModifierEquipes()) return;
  if(team && !isPresent(id) && vueEquipes !== 'saison') return; // absent : pas dans les équipes du match
  const role = firstRole(id);
  S.A = S.A.filter(x=>x.id!==id); S.B = S.B.filter(x=>x.id!==id);
  if(vueEquipes === 'saison'){ EQS.equipes.A = S.A; EQS.equipes.B = S.B; }
  if(team) S[team].push({id, role});
  saveEquipes(); renderTeams();
};
window.setRole = (id, team, role) => {
  if(!peutModifierEquipes()) return;
  const e = S[team].find(x=>x.id===id); if(e){ e.role = role; e.slot = undefined; saveEquipes(); renderTeams(); }
};
function teamStats(arr){
  const total = arr.reduce((s,e)=>s+cv(pById(e.id).ratings[e.role]),0);
  const counts = {}; POS.forEach(pos => counts[pos] = arr.filter(e=>e.role===pos).length);
  return {total, counts, n: arr.length};
}
function countsLine(c){
  return POS.map(pos => `<span style="color:${c[pos]===NEED[pos]?'var(--ok)':'var(--warn)'}">${pos.slice(0,3)} ${c[pos]}/${NEED[pos]}</span>`).join(' · ');
}
let swapSel = null; // {id, team} : joueur sélectionné avec ⇄
let animIds = new Set(); // joueurs qui viennent d'être échangés
let lastDiff = null;
const CAP = {'Attaquant':6, 'Défenseur':4, 'Gardien':1};
function sexColor(p){ return p.sexe==='Femme' ? 'var(--femme)' : p.sexe==='Homme' ? 'var(--homme)' : 'var(--line)'; }
// Bordure d'un joueur dans Équipes : bande pleine à gauche ; un remplaçant a en plus un contour pointillé
// (mêmes couleurs que Joueurs et Présences : turquoise pour un homme, violet pour une femme)
function bordureJoueur(p){
  if(statutOf(p) !== 'Remplaçant') return `border-left:5px solid ${sexColor(p)};padding-left:10px`;
  const c = p.sexe==='Femme' ? 'var(--rem-f)' : 'var(--rem-h)';
  return `border:2px dashed ${c};border-left:5px solid ${c};border-radius:10px;padding-left:10px;padding-right:6px;margin:3px 0`;
}
function sumCote(list){ return list.filter(Boolean).reduce((s,e)=>s+cv(pById(e.id).ratings[e.role]),0); }
// Chaque joueur reçoit un emplacement fixe (slot) dans sa ligne ou paire ; sans emplacement = surplus
function normalizeSlots(key){
  POS.forEach(role => {
    const list = S[key].filter(e=>e.role===role);
    const used = new Set();
    list.forEach(e => { if(e.slot!=null && e.slot<CAP[role] && !used.has(e.slot)) used.add(e.slot); else e.slot = undefined; });
    list.filter(e=>e.slot===undefined)
      .sort((a,b)=>cv(pById(b.id).ratings[role])-cv(pById(a.id).ratings[role]))
      .forEach(e => { let s=0; while(s<CAP[role] && used.has(s)) s++; if(s<CAP[role]){ e.slot=s; used.add(s); } else e.slot=null; });
  });
}
function slotGrid(key){
  normalizeSlots(key);
  const grid = {'Attaquant':Array(6).fill(null), 'Défenseur':Array(4).fill(null), 'Gardien':[null]};
  S[key].forEach(e => { if(e.slot!=null) grid[e.role][e.slot] = e; });
  return grid;
}
function countRole(key, role){ return S[key].filter(e=>e.role===role).length; }
// Abréviations du menu de position dans les équipes (la valeur enregistrée reste le nom complet)
const POS_ABR = { 'Attaquant': 'Att', 'Défenseur': 'Déf', 'Gardien': 'Gar' };
function rowHTML(e, key){
  const p = pById(e.id); const other = key==='A' ? 'B' : 'A';
  const sel = (swapSel && swapSel.id===p.id ? ' sel' : '') + (animIds.has(p.id) ? ' swap-anim' : '');
  return `<div class="member${sel}" style="${bordureJoueur(p)}" onclick="rowClick('${p.id}','${key}')">
    <div class="row" style="justify-content:space-between;flex-wrap:nowrap">
      <div class="n n-cote"><span class="n-nom">${esc(p.name)}</span>${p.ratings[e.role] ? `<span class="muted cote">· ${esc(String(p.ratings[e.role]))}</span>` : ''}</div>
      <div class="row" style="gap:4px;flex-wrap:nowrap">
        <select onclick="event.stopPropagation()" onchange="setRole('${p.id}','${key}',this.value)" style="width:auto;padding:4px 6px;font-size:12px">${posesOf(p).map(pos=>`<option value="${pos}" ${pos===e.role?'selected':''}>${POS_ABR[pos] || pos}</option>`).join('')}</select>
        <button class="small" onclick="event.stopPropagation();toggleSel('${p.id}','${key}')" title="Échanger">⇄</button>
        <button class="small danger" onclick="event.stopPropagation();moveTo('${p.id}',null)" title="Remettre dans non assignés">✕</button>
      </div>
    </div></div>`;
}
function slotRows(key, role, idxs, grid){
  return idxs.map(i => {
    const e = grid[role][i];
    if(e) return rowHTML(e,key);
    const absent = absentDeLaPlace(key, role, i);
    return `<div class="member vacant" onclick="slotClick('${key}','${role}',${i})">Vacant${absent ? ` <span class="muted">· place de ${esc(absent)}</span>` : ''}</div>`;
  }).join('');
}
window.toggleSel = (id, key) => {
  if(!peutModifierEquipes()) return;
  swapSel = (swapSel && swapSel.id===id) ? null : {id, team:key};
  renderTeams();
};
window.rowClick = (id, key) => {
  if(!swapSel) return;
  if(swapSel.id===id){ swapSel=null; renderTeams(); return; }
  const tA = swapSel.team;
  const a = S[tA].find(x=>x.id===swapSel.id), b = S[key].find(x=>x.id===id);
  if(!a || !b){ swapSel=null; renderTeams(); return; }
  if(!posesOf(pById(a.id)).includes(b.role) || !posesOf(pById(b.id)).includes(a.role)){
    $('swap-msg').textContent = 'Impossible : un des deux joueurs ne joue pas ce poste.'; return;
  }
  const aNew = {id:a.id, role:b.role, slot:b.slot};
  const bNew = {id:b.id, role:a.role, slot:a.slot};
  S.A = S.A.filter(x=>x.id!==a.id && x.id!==b.id);
  S.B = S.B.filter(x=>x.id!==a.id && x.id!==b.id);
  S[key].push(aNew); S[tA].push(bNew);
  if(vueEquipes === 'saison'){ EQS.equipes.A = S.A; EQS.equipes.B = S.B; }
  animIds = new Set([a.id, b.id]);
  swapSel = null; saveEquipes(); renderTeams(); renderMatch();
};
window.slotClick = (team, role, idx) => {
  if(!peutModifierEquipes()) return;
  if(!swapSel) return;
  const a = S[swapSel.team].find(x=>x.id===swapSel.id);
  if(!a){ swapSel=null; renderTeams(); return; }
  if(!posesOf(pById(a.id)).includes(role)){ $('swap-msg').textContent = 'Ce joueur ne joue pas ce poste.'; return; }
  S.A = S.A.filter(x=>x.id!==a.id); S.B = S.B.filter(x=>x.id!==a.id);
  S[team].push({id:a.id, role, slot:idx});
  if(vueEquipes === 'saison'){ EQS.equipes.A = S.A; EQS.equipes.B = S.B; }
  animIds = new Set([a.id]);
  swapSel = null; saveEquipes(); renderTeams(); renderMatch();
};
function renderMatchups(){
  $('matchups').classList.toggle('hidden', !voitCotes());
  if(!voitCotes()){ $('matchups').innerHTML = ''; return; }
  const gA = slotGrid('A'), gB = slotGrid('B');
  const rows = [
    ['Ligne 1 · attaque', sumCote(gA.Attaquant.slice(0,3)), sumCote(gB.Attaquant.slice(0,3))],
    ['Ligne 2 · attaque', sumCote(gA.Attaquant.slice(3,6)), sumCote(gB.Attaquant.slice(3,6))],
    ['Paire 1 · défense', sumCote(gA['Défenseur'].slice(0,2)), sumCote(gB['Défenseur'].slice(0,2))],
    ['Paire 2 · défense', sumCote(gA['Défenseur'].slice(2,4)), sumCote(gB['Défenseur'].slice(2,4))],
    ['Gardien', sumCote(gA.Gardien), sumCote(gB.Gardien)]
  ];
  $('matchups').innerHTML = `<h3>Affrontements</h3>` + rows.map(([l,a,b]) => {
    const d = Math.abs(a-b);
    return `<div class="mrow"><span>${l}</span><b style="color:var(--a)">${a}</b><span class="muted">vs</span><b style="color:var(--b)">${b}</b><span style="color:${d<=1?'var(--ok)':'var(--warn)'}">écart ${d}</span></div>`;
  }).join('');
}
let presStatut = 'Régulier';
const SUGG_KEY = 'flair-play-suggestions', VOTE_KEY = 'flair-play-votes';
function loadSugg(){ try{ return JSON.parse(localStorage.getItem(SUGG_KEY)) || []; }catch(e){ return []; } }
function saveSugg(a){ try{ localStorage.setItem(SUGG_KEY, JSON.stringify(a)); }catch(e){} }
function loadVotes(){ try{ return JSON.parse(localStorage.getItem(VOTE_KEY)) || []; }catch(e){ return []; } }
function saveVotes(a){ try{ localStorage.setItem(VOTE_KEY, JSON.stringify(a)); }catch(e){} }
function renderSugg(){
  const list = loadSugg().sort((a,b) => (b.votes-a.votes) || (a.createdAt-b.createdAt));
  const voted = loadVotes();
  $('sugg-list').innerHTML = list.length ? list.map(s => `
    <div class="sugg-row">
      <button class="plus ${voted.includes(s.id)?'on':''}" onclick="voteSugg('${s.id}')" ${voted.includes(s.id)?'disabled':''}>+ ${s.votes}</button>
      <span style="min-width:0;overflow-wrap:anywhere">${esc(s.text)}</span>
    </div>`).join('')
    : '<div class="muted" style="padding:8px 0">Aucune suggestion pour l\'instant. Sois le premier !</div>';
}
window.addSuggestion = () => {
  const inp = $('sugg-input'); const text = inp.value.trim(); if(!text) return;
  const a = loadSugg();
  a.push({id: Date.now().toString(36)+Math.random().toString(36).slice(2,6), text, votes:0, createdAt: Date.now()});
  saveSugg(a); inp.value = ''; renderSugg();
};
window.voteSugg = id => {
  const v = loadVotes(); if(v.includes(id)) return;
  const a = loadSugg(); const s = a.find(x => x.id===id); if(!s) return;
  s.votes++; saveSugg(a); v.push(id); saveVotes(v); renderSugg();
};

/* ---------- Réponses, places et liste d'attente ---------- */
const isoOf = v => v ? new Date(v).toISOString() : null;
const limiteParDefaut = debutIso => debutIso ? new Date(new Date(debutIso).getTime() - 24 * 3600e3).toISOString() : null;
const fmtDT = iso => iso ? new Date(iso).toLocaleString('fr-CA', { weekday:'short', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : '—';
const toLocalInput = iso => {
  if(!iso) return '';
  const d = new Date(iso), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
function fillSeanceSettings(){
  // « Modifier cette séance » : visible seulement s'il y a une séance choisie
  $('seance-edit').classList.toggle('hidden', !currentSeance);
  $('seance-name').value = currentSeance?.nom || '';
  $('seance-debut').value = toLocalInput(currentSeance?.debut);
  $('seance-limite').value = toLocalInput(currentSeance?.date_limite);
  $('seance-cap').value = currentSeance?.capacite || 22;
}
window.saveSeanceSettings = async () => {
  if(!isStaff() || !currentSeance) return;
  const debut = isoOf($('seance-debut').value);
  const limite = isoOf($('seance-limite').value) || limiteParDefaut(debut);
  const capacite = parseInt($('seance-cap').value, 10);
  if(!(capacite > 0)) return say('seance-msg', 'Nombre de places invalide.', false);
  const nom = $('seance-name').value.trim() || null;
  const { error } = await sb.from('seances').update({ nom, debut, date_limite: limite, capacite,
    date_seance: new Date(debut || currentSeance.date_seance).toLocaleDateString('en-CA') }).eq('id', currentSeance.id);
  if(error) return say('seance-msg', 'Erreur : ' + error.message, false);
  const id = currentSeance.id;
  await loadSeances(); await selectSeance(id);
  $('seance-edit').open = false;
  say('seance-msg', 'Match modifié.', true);
};
const rowOf = id => (S.presRow && S.presRow[id]) || null;
const deadlinePassed = () => !!(currentSeance?.date_limite && Date.now() > new Date(currentSeance.date_limite).getTime());
// Places : les réguliers qui n'ont pas encore répondu gardent leur place jusqu'à la date limite
function compteurs(){
  const cap = currentSeance?.capacite || 0;
  const confirmes = S.players.filter(p => rowOf(p.id)?.place === 'confirme').length;
  // Places gardées : seulement les réguliers vraiment « Sans réponse » (un régulier confirmé à la main
  // par le staff, sans avoir répondu, occupe déjà une place : il ne doit pas être compté deux fois)
  const reserves = deadlinePassed() ? 0 : S.players.filter(p => statutOf(p) === 'Régulier' && etatDe(p).key === 'sans').length;
  return { cap, confirmes, reserves, libres: cap - confirmes, dispoRem: cap - confirmes - reserves };
}
// Résumé des places en langage simple (affiché au-dessus de la liste des présences)
function resumePlacesHTML(c){
  const pl = (n, un, plusieurs) => `<b>${n}</b> ${n > 1 ? plusieurs : un}`;
  const libres = Math.max(c.libres, 0);
  const pct = c.cap ? Math.min(100, Math.round(c.confirmes / c.cap * 100)) : 0;
  const enAttente = S.players.filter(p => rowOf(p.id)?.place === 'attente').length;
  const lignes = [];
  if(libres === 0) lignes.push('<b>Complet.</b> Les nouvelles réponses « oui » vont dans <b>Disponibles</b>.');
  else if(!deadlinePassed() && c.reserves > 0){
    const pourRemp = Math.max(c.dispoRem, 0);
    lignes.push(`${pl(c.reserves, 'place est gardée', 'places sont gardées')} pour les réguliers qui n’ont pas encore répondu.`);
    lignes.push(pourRemp > 0
      ? `${pl(pourRemp, 'place peut', 'places peuvent')} déjà être donnée${pourRemp > 1 ? 's' : ''} aux remplaçants.`
      : 'Aucune place ne peut encore être donnée aux remplaçants.');
  } else lignes.push(`${pl(libres, 'place libre', 'places libres')}.`);
  if(enAttente) lignes.push(`${pl(enAttente, 'joueur attend', 'joueurs attendent')} une place (onglet <b>Disponibles</b>).`);
  // Date limite : affichée en premier, juste sous le titre « Confirmation des présences »
  const ligneDate = !currentSeance.date_limite ? ''
    : `<div class="pres-date">${deadlinePassed()
      ? `Date limite passée (${fmtDT(currentSeance.date_limite)}) : les nouvelles réponses « oui » vont dans <b>Disponibles</b>, et le capitaine ou un assistant les confirme.`
      : `Les réguliers ont jusqu’au <b>${fmtDT(currentSeance.date_limite)}</b> pour répondre.`}</div>`;
  return `${ligneDate}<div class="pres-sum-h"><b>${c.confirmes}</b> confirmé${c.confirmes > 1 ? 's' : ''} sur <b>${c.cap}</b> places</div>
    <div class="pres-bar${libres === 0 ? '' : ' incomplet'}"><span style="width:${pct}%"></span></div>
    ${lignes.map(l => `<div>${l}</div>`).join('')}`;
}
function rangAttente(id){
  const att = S.players.filter(p => rowOf(p.id)?.place === 'attente')
    .sort((a,b) => new Date(rowOf(a.id).repondu_at || 0) - new Date(rowOf(b.id).repondu_at || 0));
  const i = att.findIndex(p => p.id === id);
  return i < 0 ? null : i + 1;
}
function etatDe(p){
  const r = rowOf(p.id) || {};
  if(r.place === 'confirme') return { key:'conf', label:'Confirmé' };
  if(r.place === 'attente') return { key:'att', label:'Disponible · n° ' + rangAttente(p.id) };
  if(r.reponse === 'non') return { key:'abs', label:'Absent' };
  return { key:'sans', label:'Sans réponse' };
}
const WAIT_KEY = { 'Confirmés': 'conf', 'Disponibles': 'att', 'Sans réponse': 'sans', 'Absents': 'abs' };
let presWait = 'Confirmés';
window.setWaitFilter = v => { presWait = v; renderWaitlist(); };
function renderWaitlist(){
  const admin = isStaff();
  $('wait-admin').classList.toggle('hidden', !admin || !currentSeance);
  majApercuMessage();
  // Nombre de joueurs par catégorie dans chaque onglet, ex. « Confirmés (2) »
  const parCle = {};
  if(currentSeance) S.players.forEach(p => { const k = etatDe(p).key; parCle[k] = (parCle[k] || 0) + 1; });
  document.querySelectorAll('[data-wait]').forEach(b => {
    b.classList.toggle('on', b.dataset.wait === presWait);
    b.innerHTML = (currentSeance ? `<span class="seg-n">${parCle[WAIT_KEY[b.dataset.wait]] || 0}</span>` : '')
      + `<span class="seg-l">${b.dataset.wait}</span>`;
  });
  if(!currentSeance){
    $('wait-stats').textContent = '';
    $('wait-list').innerHTML = '<div class="card muted">Crée un match pour voir les places.</div>';
    return;
  }
  const c = compteurs();
  $('wait-stats').innerHTML = resumePlacesHTML(c);
  const ordre = p => { const k = etatDe(p).key; return [({conf:0, att:1, sans:2, abs:3})[k], k === 'att' ? rangAttente(p.id) : 0, statutOf(p) === 'Remplaçant' ? 1 : 0]; };
  const filtre = WAIT_KEY[presWait];
  const list = S.players.filter(p => !filtre || etatDe(p).key === filtre)
    .sort((a,b) => { const A = ordre(a), B = ordre(b); return A[0]-B[0] || A[1]-B[1] || A[2]-B[2] || a.name.localeCompare(b.name,'fr'); });
  $('wait-list').innerHTML = list.length ? list.map(p => {
    const e = etatDe(p);
    const btn = !isStaff() ? '' : e.key === 'att'
      ? `<button class="small btn-nowrap" onclick="placerJoueur('${p.id}','confirme')">Confirmer</button>`
      : e.key === 'conf' ? `<button class="small btn-nowrap" title="Retirer de l’équipe : le joueur retourne dans Disponibles" onclick="placerJoueur('${p.id}','retirer')">Retirer</button>` : '';
    // Une ligne compacte par joueur. L'état est déjà donné par l'onglet ; on garde seulement le rang dans Disponibles.
    // Rang dans Disponibles : visible par le capitaine, les assistants et le super admin seulement
    const rang = e.key === 'att' && (admin || isSuperAdmin) ? `<span class="pill pres-rang">n° ${rangAttente(p.id)}</span>` : '';
    // Statut (Régulier ou Remplaçant) et sexe donnés par la bordure, comme dans Joueurs ; la cote remplace l'étiquette
    return `<div class="pres-row ${classesJoueur(p)}">
      <div class="pres-who"><span class="pres-name">${esc(p.name)}</span>${coteCourteHTML(p)}</div>${rang}${btn}
    </div>`;
  }).join('') : '<div class="card muted">Aucun joueur dans cette liste.</div>';
}
window.placerJoueur = async (id, action) => {
  if(!isStaff() || !currentSeance) return;
  const r = rowOf(id) || {};
  const cible = action === 'retirer' ? 'attente' : action;
  if(cible === 'confirme'){
    const c = compteurs();
    const libre = deadlinePassed() ? c.libres : c.dispoRem;
    if(libre <= 0 && !confirm('Il ne reste pas de place libre selon la règle (places réservées aux réguliers). Confirmer quand même ?')) return;
  }
  const obj = { seance_id: currentSeance.id, player_id: id, place: cible, present: cible === 'confirme' };
  // Retirer de l'équipe : le joueur (régulier ou remplaçant) va toujours dans Disponibles, jamais dans Absents.
  // Il garde son rang s'il avait déjà répondu « oui », sinon il passe à la fin de la liste.
  if(action === 'retirer') Object.assign(obj, { reponse: 'oui',
    repondu_at: (r.reponse === 'oui' && r.repondu_at) || new Date().toISOString() });
  const { error } = await sb.from('presences').upsert(obj);
  if(error) return say('wait-msg', 'Erreur : ' + error.message, false);
  if(cible !== 'confirme'){ S.A = S.A.filter(x => x.id !== id); S.B = S.B.filter(x => x.id !== id); }
  await loadSeancePresences(); renderPresences(); renderTeams();
};
// Message à coller dans le groupe : l'essentiel seulement (invitation, nom et date du match, lien vers l'onglet Présences)
function texteMessage(){
  const url = location.href.split('?')[0].split('#')[0] + '#ligue=' + currentLeague.id + '&onglet=presences';
  // « Nom - date » ; « Match - date » si le match n'a pas de nom
  const nom = (currentSeance.nom || 'Match') + (currentSeance.debut ? ' - ' + fmtDT(currentSeance.debut) : '');
  return `Confirmez votre présence\n${nom}\n${url}`;
}
function majApercuMessage(){
  if(!isAdmin() && !isStaff()) return;
  $('wait-text').value = currentSeance && currentSeance.date_limite
    ? texteMessage()
    : 'Enregistre la date limite du match (Modifier ce match) pour voir le message.';
}
window.copierMessage = async () => {
  if(!currentSeance || !currentSeance.date_limite) return say('groupe-msg', 'Enregistre d’abord la date limite du match.', false);
  const txt = texteMessage();
  $('wait-text').value = txt;
  try{ await navigator.clipboard.writeText(txt); say('groupe-msg', 'Message copié. Colle-le dans le groupe.', true); }
  catch(e){ $('wait-text').select(); say('groupe-msg', 'Copie automatique impossible : le texte est sélectionné, copie-le à la main.', false); }
};
function renderReponse(){
  const box = $('rep-box');
  if(!currentSeance || !S.myId){ box.classList.add('hidden'); return; }
  // Joueur de la ligue, mais pas de cette saison : il voit les matchs sans pouvoir répondre
  if(!S.players.some(p => p.id === S.myId)){
    const dansLigue = (S.ligue || []).some(p => p.id === S.myId);
    box.classList.toggle('hidden', !dansLigue);
    box.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Ma réponse</div>
      <div class="rep-status none">Tu n’es pas inscrit à cette saison. Pour la rejoindre, demande le lien d’invitation au capitaine.</div>`;
    return;
  }
  box.classList.remove('hidden');
  const moi = S.players.find(p => p.id === S.myId);
  const rem = statutOf(moi) === 'Remplaçant';
  const r = rowOf(S.myId) || {};
  const e = etatDe({ id: S.myId });
  const rang = rangAttente(S.myId);
  const limite = currentSeance.date_limite ? 'Date limite : ' + fmtDT(currentSeance.date_limite) : 'Pas de date limite';
  const libOui = rem ? 'Disponible' : 'Présent';
  const libNon = rem ? 'Indisponible' : 'Absent';
  // Boutons : sans réponse = estompés ; un choix = celui-ci en couleur pleine, l'autre estompé
  const cls = (val) => {
    const base = val === 'oui' ? (rem ? 'rem-oui' : 'rep-oui') : 'rem-non';
    if(!r.reponse) return `rep-btn ${base} faded`;
    return `rep-btn ${base} ${r.reponse === val ? 'sel' : 'faded'}`;
  };
  // Encadré d'état : clair pour le joueur
  let etat, couleur;
  if(e.key === 'conf'){
    couleur = 'ok'; etat = '<b>Tu es confirmé(e) pour ce match.</b>';
  } else if(e.key === 'att'){
    couleur = 'att';
    const raison = (!rem && deadlinePassed()) ? 'La date limite est passée : tu es en file d’attente.'
      : (!rem) ? 'Toutes les places sont prises : tu es en file d’attente.'
      : 'Tu es disponible : l’admin confirmera les remplaçants au besoin.';
    etat = rem ? `<b>En attente.</b><br>${raison}` : `<b>En attente, n° ${rang}.</b><br>${raison}`;
  } else if(e.key === 'abs'){
    couleur = 'bad'; etat = `<b>${rem ? 'Tu es indisponible.' : 'Tu ne seras pas là.'}</b>`;
  } else {
    couleur = 'none'; etat = '<b>Tu n’as pas encore répondu.</b>';
  }
  box.innerHTML = `<div style="font-weight:700;margin-bottom:6px">Ma réponse</div>
    <div class="muted" style="font-size:14px;margin-bottom:12px">${limite}${equipeDe(S.myId) ? `<br>Ton équipe : <b>${esc(nomEquipe(equipeDe(S.myId)))}</b>` : ''}</div>
    <div class="row" style="gap:8px;margin-bottom:12px">
      <button class="${cls('oui')}" onclick="repondre('oui')">${libOui}</button>
      <button class="${cls('non')}" onclick="repondre('non')">${libNon}</button>
    </div>
    <div class="rep-status ${couleur}">${etat}</div>
    <div id="rep-msg" class="msg"></div>`;
}
window.repondre = async reponse => {
  if(!currentSeance) return;
  const { error } = await sb.rpc('repondre_presence', { p_seance: currentSeance.id, p_reponse: reponse });
  if(error) return say('rep-msg', 'Erreur : ' + error.message, false);
  await loadSeancePresences(); renderPresences(); renderTeams();
  say('rep-msg', reponse === 'oui' ? 'Réponse enregistrée.' : 'Merci, ta place est libérée.', true);
};

window.setPresStatut = v => { presStatut = v; renderPresences(); };
window.toggleSousAdmin = async (id, estSous) => {
  if(!isAdmin()) return;
  const { error } = await sb.rpc('set_sous_admin', { p_league: currentLeague.id, p_player: id, p_on: !estSous });
  if(error) return say('lp-msg', 'Erreur : ' + error.message, false);
  say('lp-msg', estSous ? 'Assistant retiré.' : 'Assistant nommé. Il verra ses nouveaux droits à sa prochaine ouverture de la ligue.', true);
  if(await loadLeaguePlayers()) renderPlayers();
};
window.togglePresence = async id => {
  if(!isStaff() || !currentSeance) return;
  const now = !isPresent(id);
  // Marqué absent à la main par le staff : il va dans Absents (réponse « non »), pas dans Disponibles.
  // (Le bouton « Retirer » de l'onglet Confirmés, lui, remet dans Disponibles : voir placerJoueur.)
  const obj = { seance_id: currentSeance.id, player_id: id, place: now ? 'confirme' : null, present: now };
  if(!now) obj.reponse = 'non';
  const { error } = await sb.from('presences').upsert(obj);
  if(error) return say('seance-msg', 'Erreur : ' + error.message, false);
  if(!now){ S.A = S.A.filter(x=>x.id!==id); S.B = S.B.filter(x=>x.id!==id); }
  await loadSeancePresences(); renderPresences(); renderTeams();
};
// Remplaçant : le staff choisit directement Présent, Disponible ou Absent
window.setPresenceRem = async (id, etat) => {
  if(!isStaff() || !currentSeance) return;
  const r = rowOf(id) || {};
  const obj = { seance_id: currentSeance.id, player_id: id };
  if(etat === 'present') Object.assign(obj, { place: 'confirme', present: true });
  else if(etat === 'dispo') Object.assign(obj, { place: 'attente', present: false, reponse: 'oui',
    // garde son rang s'il avait déjà répondu « oui », sinon il passe à la fin de la liste
    repondu_at: (r.reponse === 'oui' && r.repondu_at) || new Date().toISOString() });
  else Object.assign(obj, { place: null, present: false, reponse: 'non' });
  const { error } = await sb.from('presences').upsert(obj);
  if(error) return say('seance-msg', 'Erreur : ' + error.message, false);
  if(etat !== 'present'){ S.A = S.A.filter(x=>x.id!==id); S.B = S.B.filter(x=>x.id!==id); }
  await loadSeancePresences(); renderPresences(); renderTeams();
};
function choixRemHTML(p){
  const rep = rowOf(p.id)?.reponse;
  const cur = isPresent(p.id) ? 'present' : rep === 'oui' ? 'dispo' : rep === 'non' ? 'absent' : '';
  return `<div class="tri">${[['present','Présent'],['dispo','Dispo'],['absent','Absent']].map(([k,l]) =>
    `<button class="tri-${k}${cur === k ? ' on' : ''}" onclick="setPresenceRem('${p.id}','${k}')">${l}</button>`).join('')}</div>`;
}
// Couleur du bouton : vert = présent/confirmé, jaune = disponible, rouge = indisponible, gris = sans réponse
function classeBouton(p){
  const rep = rowOf(p.id)?.reponse;
  if(isPresent(p.id)) return 'on';
  if(statutOf(p) === 'Remplaçant'){
    if(rep === 'oui') return 'dispo';
    if(rep === 'non') return 'indispo';
    return 'wait';
  }
  return rep ? '' : 'wait';
}
function etiquetteBouton(p){
  const rep = rowOf(p.id)?.reponse;
  if(isPresent(p.id)) return 'Présent';
  if(statutOf(p) === 'Remplaçant'){
    return rep === 'oui' ? 'Disponible' : rep === 'non' ? 'Indisponible' : 'Sans réponse';
  }
  return rep ? 'Absent' : 'Sans réponse';
}
// Classes de bordure d'un joueur (mêmes couleurs que les cartes de Joueurs)
const classesJoueur = p => [p.sexe==='Femme'?'femme':p.sexe==='Homme'?'homme':'', statutOf(p)==='Remplaçant'?'remp':''].join(' ').trim();
// Cote par position, en court (« Att 7 · Déf 5 ») : seulement pour ceux qui voient les cotes
function coteCourteHTML(p){
  if(!voitCotes()) return '';
  const t = posesOf(p).filter(pos => p.ratings[pos]).map(pos => `${POS_ABR[pos] || pos} <b>${esc(String(p.ratings[pos]))}</b>`);
  return t.length ? `<span class="pres-cote">${t.join(' · ')}</span>` : '';
}
function renderPresences(){
  const admin = isStaff();
  renderWaitlist(); renderReponse();
  // Liste Réguliers/Remplaçants : capitaine, assistants et super admin seulement
  const voirListe = isStaff() || isSuperAdmin;
  $('pres-manuel').classList.toggle('hidden', !voirListe);
  $('seance-admin').classList.toggle('hidden', !admin);
  const list = S.players.filter(p => statutOf(p) === presStatut).sort((a,b) => a.name.localeCompare(b.name,'fr'));
  const nPres = list.filter(p => isPresent(p.id)).length;
  $('pres-reg').classList.toggle('on', presStatut==='Régulier');
  $('pres-rem').classList.toggle('on', presStatut==='Remplaçant');
  if(!currentSeance){
    $('pres-count').textContent = '';
    $('pres-list').innerHTML = '<div class="card muted">Crée un match ci-dessus pour marquer les présences.</div>';
    return;
  }
  $('pres-count').textContent = nPres + ' / ' + list.length + ' présent(s)';
  $('pres-list').innerHTML = list.length ? list.map(p => `
    <div class="card ${p.sexe==='Femme'?'femme':p.sexe==='Homme'?'homme':''} ${statutOf(p)==='Remplaçant'?'remp':''}">
      <div class="row" style="justify-content:space-between;flex-wrap:nowrap">
        <div style="min-width:0">
          <div style="font-size:17px;font-weight:700">${esc(p.name)}</div>
          <div style="margin-top:6px">${posesOf(p).map(pos=>`<span class="pill">${pos}${voitCotes() && p.ratings[pos] ? ` <b>${esc(String(p.ratings[pos]))}</b>` : ''}</span>`).join('')}</div>
        </div>
        ${admin && statutOf(p) === 'Remplaçant' ? choixRemHTML(p)
          : `<button class="pres-btn ${classeBouton(p)}" ${admin ? `onclick="togglePresence('${p.id}')"` : 'disabled'}>${etiquetteBouton(p)}</button>`}
      </div>
    </div>`).join('') : '<div class="card muted">Aucun joueur dans cette liste.</div>';
}

// Encadré « Équipes de la saison » en haut de l'onglet Équipes
function rendreEquipesSaisonBox(){
  const box = $('eqs-box'); if(!box) return;
  const actif = modeSaison(), saison = vueEquipes === 'saison';
  const perso = !!(currentSeance && currentSeance.equipes && currentSeance.equipes.perso);
  const vide = !EQS.equipes.A.length && !EQS.equipes.B.length;
  // Bouton court ; ce qu'il fait est expliqué dessous, selon la vue
  $('gen').textContent = 'Générer les équipes';
  const regle = 'Chaque joueur joue à la position de sa cote. Par équipe : 6 attaquants, 4 défenseurs, 1 gardien.';
  $('gen-aide').textContent = saison ? 'Répartit tous les réguliers de la saison en deux équipes de force égale ; ceux en trop vont « En surplus ». ' + regle
    : actif ? 'Refait les équipes de ce match seulement, avec les joueurs confirmés. Les équipes de la saison ne changent pas. ' + regle
    : 'Deux équipes de force égale avec les joueurs confirmés. ' + regle;
  if(!currentSaison || (!isStaff() && !actif)){ box.innerHTML = ''; box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  if(!isStaff()){
    box.innerHTML = `<div class="card eqs-card"><b>Équipes de la saison : ${esc(nomEquipe('A'))} contre ${esc(nomEquipe('B'))}</b>
      <div class="muted eqs-aide">${perso ? 'Le capitaine a modifié les équipes pour ce match.' : 'Un régulier absent laisse sa place à un remplaçant confirmé.'}</div></div>`;
    return;
  }
  const aide = actif && !saison && vide ? 'Les équipes de la saison ne sont pas encore faites : ouvre « Équipes de la saison » pour les générer ou placer les réguliers.' : '';
  // Deux vues ; leur explication est dans la légende sous les boutons
  const vue = (v, titre) => `<button class="seg${vueEquipes === v ? ' on' : ''}" onclick="vueEquipesChoisir('${v}')" aria-pressed="${vueEquipes === v}">${titre}</button>`;
  box.innerHTML = `<div class="card eqs-card">
    <label class="eqs-case"><input type="checkbox"${actif ? ' checked' : ''} onchange="basculerModeSaison(this.checked)">
      <span><b>Garder les mêmes équipes toute la saison</b><span class="muted">Chaque match part des équipes de la saison ; seuls les absents sont remplacés.</span></span></label>
    ${actif ? `<div class="row pa-vues eqs-vues">${vue('match', 'Équipes du jour')}${vue('saison', 'Équipes de la saison')}</div>
      <dl class="eqs-legende">
        <div><dt>Équipes du jour</dt><dd>les équipes du match choisi, selon les présences : un absent est remplacé par un remplaçant confirmé. Un changement vaut pour ce match seulement.</dd></div>
        <div><dt>Équipes de la saison</dt><dd>les équipes de base, avec tous les réguliers, présents ou non. Un changement vaut pour toute la saison.</dd></div>
      </dl>` : ''}
    ${aide ? `<div class="muted eqs-aide">${aide}</div>` : ''}
    ${actif && !saison && perso ? `<div class="eqs-perso"><span>Équipes modifiées pour ce match. Le prochain match repartira des équipes de la saison.</span>
      <button class="mini" onclick="revenirEquipesSaison()">Revenir aux équipes de la saison</button></div>` : ''}
  </div>`;
}
function renderTeams(){
  syncEquipes();
  $('tab-equipes').classList.toggle('readonly', !isStaff());
  rendreEquipesSaisonBox();
  $('share-box').classList.toggle('hidden', !(isStaff() || isSuperAdmin));
  $('teams-ro').textContent = isStaff() ? '' : 'Lecture seule : seul le capitaine ou un assistant modifie les équipes.';
  const d = Math.abs(sumCote(S.A) - sumCote(S.B));
  $('diff').innerHTML = !voitCotes() ? ''
    : (S.A.length||S.B.length)
    ? `Écart de cote total : <b class="${d<=1?'':'off'}">${d}</b> point(s)`
    : '<span class="muted">Génère les équipes ou assigne les joueurs manuellement.</span>';
  if(lastDiff!==null && lastDiff!==d){ const el=$('diff'); el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse'); }
  lastDiff = d;
  $('tab-equipes').classList.toggle('swap-mode', !!swapSel);
  $('swap-msg').textContent = swapSel ? 'Clique sur un autre joueur ou sur un poste Vacant pour l\'échanger. Clique à nouveau sur ⇄ pour annuler.' : '';
  const cnt = (n,need) => `<span style="color:${n===need?'var(--ok)':'var(--warn)'}">${n}/${need}</span>`;
  const teamHTML = key => {
    const g = slotGrid(key);
    const surplus = S[key].filter(e=>e.slot==null);
    return `
      <input value="${esc(S.names[key])}" aria-label="Nom de l’équipe ${key}" ${isStaff() ? '' : 'readonly title="Seul le capitaine ou un assistant peut changer le nom"'} onchange="changerNomEquipe('${key}', this.value)">
      ${voitCotes() ? `<div class="muted" style="margin-bottom:10px">Total ${sumCote(S[key])}</div>` : '<div style="margin-bottom:10px"></div>'}
      <div class="sec">
        <div class="sec-h">Attaquants ${cnt(countRole(key,'Attaquant'),6)}</div>
        <div class="lbl">Ligne 1</div>${slotRows(key,'Attaquant',[0,1,2],g)}
        <div class="lbl">Ligne 2</div>${slotRows(key,'Attaquant',[3,4,5],g)}
      </div>
      <div class="sec">
        <div class="sec-h">Défense ${cnt(countRole(key,'Défenseur'),4)}</div>
        <div class="lbl">Paire 1</div>${slotRows(key,'Défenseur',[0,1],g)}
        <div class="lbl">Paire 2</div>${slotRows(key,'Défenseur',[2,3],g)}
      </div>
      <div class="sec">
        <div class="sec-h">Gardien ${cnt(countRole(key,'Gardien'),1)}</div>
        ${slotRows(key,'Gardien',[0],g)}
      </div>
      ${surplus.length ? `<div class="sec"><div class="lbl">En surplus</div>${surplus.map(e=>rowHTML(e,key)).join('')}</div>` : ''}`;
  };
  $('team-A').innerHTML = teamHTML('A');
  $('team-B').innerHTML = teamHTML('B');

  const assigned = new Set([...S.A,...S.B].map(e=>e.id));
  const un = candidatsEquipes().filter(p=>!assigned.has(p.id));
  $('unassigned').innerHTML = un.length ? un.map(p=>`
    <div class="member row" style="justify-content:space-between;flex-wrap:nowrap;${bordureJoueur(p)}">
      <div class="n">${esc(p.name)} <span class="muted">· ${posesOf(p).join(', ')}</span></div>
      <div class="row" style="gap:4px;flex-wrap:nowrap">
        <button class="small" style="background:var(--a);color:#fff;border:none" onclick="moveTo('${p.id}','A')">→ A</button>
        <button class="small" style="background:var(--b);color:#fff;border:none" onclick="moveTo('${p.id}','B')">→ B</button>
      </div>
    </div>`).join('') : `<div class="muted">${vueEquipes === 'saison' ? 'Tous les réguliers ont une équipe.' : 'Tous les joueurs sont assignés.'}</div>`;
  renderMatchups();
  if(animIds.size) setTimeout(() => { animIds = new Set(); }, 800);
}

/* ---------- match ---------- */
/* ---------- Séances (base) ---------- */
let seances = [];          // séances de la ligue
let currentSeance = null;  // séance choisie
let finishedMatches = [];  // matchs terminés de la ligue
const nameOf = id => (pById(id) && pById(id).name) || ((S.ligue || []).find(p => p.id === id) || {}).name || 'Joueur retiré';
const seanceLabel = s => (s.nom ? s.nom + ' · ' : '') + new Date(s.date_seance + 'T12:00:00').toLocaleDateString('fr-CA', {dateStyle:'medium'});
const seanceKey = () => 'flair-play-seance-' + (currentLeague ? currentLeague.id : '');
async function loadSeances(){
  const { data, error } = await sb.from('seances').select('id,nom,date_seance,created_at,capacite,debut,date_limite,equipes')
    .eq('league_id', currentLeague.id).eq('saison_id', currentSaison ? currentSaison.id : '00000000-0000-0000-0000-000000000000')
    .order('date_seance', {ascending:false}).order('created_at', {ascending:false});
  if(error){ say('seance-msg', 'Erreur : ' + error.message, false); return; }
  seances = data || [];
  let pick = null;
  try{ pick = localStorage.getItem(seanceKey()); }catch(e){}
  currentSeance = seances.find(s => s.id === pick) || seances[0] || null;
  renderSeanceSelect();
  fillSeanceSettings(); // avant : les champs restaient vides tant qu'on ne changeait pas de séance
}
function renderSeanceSelect(){
  $('seance-select').innerHTML = seances.length
    ? seances.map(s => `<option value="${s.id}" ${currentSeance && s.id===currentSeance.id ? 'selected' : ''}>${esc(seanceLabel(s))}</option>`).join('')
    : '<option value="">Aucun match</option>';
}
window.selectSeance = async id => {
  currentSeance = seances.find(s => s.id === id) || null;
  fillSeanceSettings();
  loadTeamsFromSeance();
  try{ if(currentSeance) localStorage.setItem(seanceKey(), currentSeance.id); }catch(e){}
  await loadSeancePresences();
  await loadCurrentMatch();
  renderPresences(); renderTeams(); renderMatch();
};
// Formulaire « Nouvelle séance » : séparé de « Modifier cette séance », vide à l'ouverture
window.openNewSeance = open => {
  $('new-seance').classList.toggle('hidden', !open);
  $('btn-new-seance').classList.toggle('hidden', open);
  if(open){
    $('new-name').value = ''; $('new-debut').value = ''; $('new-limite').value = '';
    $('new-cap').value = currentSeance?.capacite || 22; // même nombre de places que la séance affichée
    $('seance-edit').open = false;
    $('new-name').focus();
  }
};
window.createSeance = async () => {
  if(!isStaff()) return;
  const nom = $('new-name').value.trim() || null;
  const debut = isoOf($('new-debut').value);
  const limite = isoOf($('new-limite').value) || limiteParDefaut(debut);
  const capacite = parseInt($('new-cap').value, 10);
  if(!(capacite > 0)) return say('seance-msg', 'Nombre de places invalide.', false);
  if(!currentSaison) return say('seance-msg', 'Aucune saison : crée d’abord une saison (Gestion › Réglages).', false);
  const { data, error } = await sb.from('seances')
    .insert({ league_id: currentLeague.id, saison_id: currentSaison.id, nom, debut, date_limite: limite, capacite,
      date_seance: new Date(debut || Date.now()).toLocaleDateString('en-CA') })
    .select('id').single();
  if(error) return say('seance-msg', 'Erreur : ' + error.message, false);
  openNewSeance(false);
  await loadSeances();
  await selectSeance(data.id);
  say('seance-msg', 'Match créé.', true);
};
async function loadSeancePresences(){
  S.presence = {}; S.presRow = {};
  if(S.myId === undefined){
    const { data: me } = await sb.from('players').select('id').eq('user_id', currentUser.id).maybeSingle();
    S.myId = me?.id || null;
  }
  if(!currentSeance) return;
  const { data, error } = await sb.from('presences').select('player_id,present,reponse,repondu_at,place').eq('seance_id', currentSeance.id);
  if(error) return say('seance-msg', 'Erreur présences : ' + error.message, false);
  (data || []).forEach(r => { S.presence[r.player_id] = r.present; S.presRow[r.player_id] = r; });
}

/* ---------- Match en cours (base) ---------- */
function eventFromRow(ev){
  return { id: ev.id, team: ev.team, scorerId: ev.scorer_id, assistIds: ev.assist_ids || [],
    scorer: nameOf(ev.scorer_id), assists: (ev.assist_ids || []).map(nameOf),
    time: new Date(ev.created_at).toLocaleTimeString('fr-CA', {hour:'2-digit', minute:'2-digit'}) };
}
async function loadCurrentMatch(){
  S.matchId = null; S.score = {A:0, B:0}; S.events = [];
  if(!currentSeance) return;
  // Le plus ancien match en cours fait foi : tous les appareils retombent sur le même
  const { data, error } = await sb.from('matches')
    .select('id,team_a,team_b,score_a,score_b,played_at,match_events(id,team,scorer_id,assist_ids,created_at)')
    .eq('league_id', currentLeague.id).eq('seance_id', currentSeance.id).eq('status', 'en_cours')
    .order('played_at', {ascending:true});
  if(error) return say('seance-msg', 'Erreur match : ' + error.message, false);
  const m = data && data[0];
  if(!m) return;
  let rows = m.match_events || [];
  // Deux appareils ont commencé le match en même temps : on regroupe les buts dans le premier et on retire les doubles
  const doubles = data.slice(1);
  if(doubles.length && isStaff()){
    const ids = doubles.map(x => x.id);
    const { error: e1 } = await sb.from('match_events').update({ match_id: m.id }).in('match_id', ids);
    if(!e1){
      await sb.from('matches').delete().in('id', ids);
      doubles.forEach(x => { rows = rows.concat(x.match_events || []); });
    }
  }
  S.matchId = m.id;
  S.names = {A: m.team_a, B: m.team_b};
  S.events = rows.slice()
    .sort((a,b) => new Date(a.created_at) - new Date(b.created_at))
    .map(eventFromRow);
  // Le score suit toujours les buts enregistrés (jamais la mémoire d'un appareil)
  S.score = scoreDesButs(S.events);
  if(isStaff() && (S.score.A !== m.score_a || S.score.B !== m.score_b)) await enregistrerScore();
}
const scoreDesButs = evs => ({ A: evs.filter(e => e.team === 'A').length, B: evs.filter(e => e.team === 'B').length });
async function enregistrerScore(){
  if(!S.matchId) return;
  const { error } = await sb.from('matches').update({ score_a: S.score.A, score_b: S.score.B }).eq('id', S.matchId);
  if(error) alert('Erreur : ' + error.message);
}
// Crée le match en cours au premier but de la séance
async function ensureMatch(){
  if(!currentSeance){ alert('Crée ou choisis un match dans l’onglet Présences avant de noter le pointage.'); return false; }
  // Relit la base : le match a peut-être déjà été commencé (ou terminé) sur un autre appareil
  await loadCurrentMatch();
  if(S.matchId) return true;
  const id = newUuid();
  vueEquipes = 'match'; syncEquipes(); // alignement du match (équipes de la saison : recalculé)
    const rosters = { A: S.A.map(e => e.id), B: S.B.map(e => e.id) };
  const { error } = await sb.from('matches').insert({
    id, league_id: currentLeague.id, seance_id: currentSeance.id,
    team_a: S.names.A, team_b: S.names.B, score_a: 0, score_b: 0, status: 'en_cours', rosters
  });
  if(error){ alert('Erreur : ' + error.message); return false; }
  S.matchId = id;
  return true;
}
window.finishMatch = async () => {
  if(finishArmed === null){
    // 1er clic : demande confirmation (sans fenêtre native)
    finishArmed = setTimeout(() => { finishArmed = null; renderMatch(); }, 4000);
    renderMatch(); return;
  }
  clearTimeout(finishArmed); finishArmed = null;
  // Relit les buts de tous les appareils avant de terminer : le score affiché est le vrai total
  await loadCurrentMatch();
  if(!S.matchId){
    await loadFinishedMatches(); renderMatch();
    alert('Aucun match en cours : il a peut-être déjà été terminé sur un autre appareil.');
    return;
  }
  renderMatch();
  // 2e confirmation : fenêtre avec le score final
  if(!confirm(`Terminer le match ?

${S.names.A} ${S.score.A} – ${S.score.B} ${S.names.B}

Il passera dans « Matchs terminés ».`)){ renderMatch(); return; }
  if(!S.events.length){
    // aucun but : on ne garde pas de match vide
    await sb.from('matches').delete().eq('id', S.matchId);
  } else {
    vueEquipes = 'match'; syncEquipes(); // alignement du match (équipes de la saison : recalculé)
    const rosters = { A: S.A.map(e => e.id), B: S.B.map(e => e.id) };
    const { error } = await sb.from('matches').update({
      status: 'termine', team_a: S.names.A, team_b: S.names.B,
      score_a: S.score.A, score_b: S.score.B, rosters
    }).eq('id', S.matchId);
    if(error){ alert('Erreur : ' + error.message); return; }
  }
  S.matchId = null; S.score = {A:0, B:0}; S.events = []; pending = null;
  await loadFinishedMatches();
  renderMatch();
};
async function loadFinishedMatches(){
  if(!currentLeague) return;
  if(!currentSaison){ finishedMatches = []; return; }
  const { data, error } = await sb.from('matches')
    .select('id,seance_id,played_at,team_a,team_b,score_a,score_b,rosters,match_events(id,team,scorer_id,assist_ids,created_at)')
    .eq('league_id', currentLeague.id).eq('saison_id', currentSaison.id).eq('status', 'termine').order('played_at', {ascending:false});
  if(error){ $('stats-sub').textContent = 'Erreur : ' + error.message; return; }
  finishedMatches = data || [];
}
// Filtre des stats : 'tous', 'A', 'B' ou 'rem' (équipes de la saison actives)
let statsFiltre = 'tous';
window.filtrerStats = f => { statsFiltre = f; renderStats(); };
// Équipe affichée dans les stats : équipe de la saison (régulier), « Remplaçant », ou « — »
function equipeStats(id){
  const p = pById(id);
  if(p && statutOf(p) === 'Remplaçant') return { cle: 'rem', nom: 'Remplaçant' };
  const k = equipeDe(id);
  return k ? { cle: k, nom: nomEquipe(k) } : { cle: '', nom: '—' };
}
// Classement des équipes de la saison : parties terminées depuis l'activation du mode
function classementHTML(){
  if(!modeSaison()) return '';
  const depuis = EQS.actif_depuis ? new Date(EQS.actif_depuis).getTime() : 0;
  const t = { A: { mj:0, v:0, d:0, n:0, bp:0, bc:0 }, B: { mj:0, v:0, d:0, n:0, bp:0, bc:0 } };
  finishedMatches.filter(m => new Date(m.played_at).getTime() >= depuis).forEach(m => {
    const a = Number(m.score_a) || 0, b = Number(m.score_b) || 0;
    [['A', a, b], ['B', b, a]].forEach(([k, pour, contre]) => {
      const x = t[k]; x.mj++; x.bp += pour; x.bc += contre;
      if(pour > contre) x.v++; else if(pour < contre) x.d++; else x.n++;
    });
  });
  const ordre = ['A', 'B'].sort((x, y) => (t[y].v * 2 + t[y].n) - (t[x].v * 2 + t[x].n) || (t[y].bp - t[y].bc) - (t[x].bp - t[x].bc));
  const diff = x => (x > 0 ? '+' : '') + x;
  return `<div class="card"><h3>Classement des équipes</h3>
    <div class="cl-row cl-head"><span>Équipe</span><span title="Matchs joués">MJ</span><span title="Victoires">V</span><span title="Défaites">D</span><span title="Nuls">N</span><span title="Buts pour">BP</span><span title="Buts contre">BC</span><span title="Différence">Diff</span></div>
    ${ordre.map(k => { const x = t[k]; return `<div class="cl-row"><span>${esc(nomEquipe(k))}</span><span>${x.mj}</span><b>${x.v}</b><span>${x.d}</span><span>${x.n}</span><span>${x.bp}</span><span>${x.bc}</span><b>${diff(x.bp - x.bc)}</b></div>`; }).join('')}
    <div class="muted" style="font-size:12px;margin-top:8px">Parties terminées depuis que les équipes de la saison sont activées.</div></div>`;
}
function renderStats(){
  const st = {};
  const get = id => (st[id] ||= {id, name: nameOf(id), mj:0, b:0, p:0});
  finishedMatches.forEach(m => {
    const r = m.rosters || {};
    new Set([...(r.A||[]), ...(r.B||[])]).forEach(id => get(id).mj++);
    (m.match_events || []).forEach(ev => {
      if(ev.scorer_id) get(ev.scorer_id).b++;
      (ev.assist_ids || []).forEach(id => get(id).p++);
    });
  });
  const mode = modeSaison();
  if(!mode) statsFiltre = 'tous';
  const rows = Object.values(st)
    .filter(r => statsFiltre === 'tous' || equipeStats(r.id).cle === statsFiltre)
    .sort((x,y) => ((y.b+y.p)-(x.b+x.p)) || (y.b-x.b) || x.name.localeCompare(y.name,'fr'));
  $('stats-classement').innerHTML = classementHTML();
  $('stats-filtre').innerHTML = mode ? [['tous', 'Tous'], ['A', nomEquipe('A')], ['B', nomEquipe('B')], ['rem', 'Remplaçants']]
    .map(([k, t]) => `<button class="seg${statsFiltre === k ? ' on' : ''}" onclick="filtrerStats('${k}')" aria-pressed="${statsFiltre === k}">${esc(t)}</button>`).join('') : '';
  $('stats-filtre').classList.toggle('hidden', !mode);
  $('stats-sub').textContent = finishedMatches.length
    ? finishedMatches.length + ' match(s) terminé(s) · Pts = buts + passes'
    : 'Aucun match terminé pour l’instant.';
  $('stats-table').innerHTML = rows.length ? `
    <div class="st-row st-head"><span>#</span><span>Joueur</span><span>MJ</span><span>B</span><span>P</span><span>Pts</span></div>
    ${rows.map((r,i) => `<div class="st-row"><span class="muted">${i+1}</span><span class="st-name">${esc(r.name)}${mode ? `<span class="st-equipe">${esc(equipeStats(r.id).nom)}</span>` : ''}</span><span>${r.mj}</span><span>${r.b}</span><span>${r.p}</span><b>${r.b+r.p}</b></div>`).join('')}`
    : `<div class="muted">${finishedMatches.length ? 'Aucun joueur pour ce filtre.' : 'Les statistiques apparaîtront après le premier match terminé.'}</div>`;
}
// Parties d'un même match (soirée) : numérotées dans l'ordre où elles ont été jouées
function numeroPartie(x){
  const memeSoir = finishedMatches.filter(y => y.seance_id && y.seance_id === x.seance_id)
    .sort((a,b) => new Date(a.played_at) - new Date(b.played_at));
  return memeSoir.length > 1 ? memeSoir.findIndex(y => y.id === x.id) + 1 : null;
}
function titrePartie(x){
  const s = seances.find(y => y.id === x.seance_id);
  const nom = s ? (s.nom || 'Match du ' + new Date(s.date_seance + 'T12:00:00').toLocaleDateString('fr-CA', {dateStyle:'medium'})) : 'Match';
  const n = numeroPartie(x);
  return nom + (n ? ' · Partie ' + n : '');
}
function renderHistory(){
  const m = finishedMatches;
  const staff = isStaff();
  $('history').innerHTML = m.length ? m.map(x => {
    const d = new Date(x.played_at).toLocaleString('fr-CA', {dateStyle:'medium', timeStyle:'short'});
    const ev = (x.match_events || []).slice().sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
    const equipe = t => esc(t === 'A' ? x.team_a : x.team_b);
    const ligneBut = e => `${equipe(e.team)} : ${esc(nameOf(e.scorer_id))}${(e.assist_ids||[]).length ? ' (passe : ' + e.assist_ids.map(id => esc(nameOf(id))).join(', ') + ')' : ''}`;
    const enModif = staff && histEdit === x.id;
    // Tableau de score : équipe A (bleu) à gauche, équipe B (rouge) à droite ; le perdant est estompé
    const gagnant = x.score_a > x.score_b ? 'A' : x.score_b > x.score_a ? 'B' : null;
    const nomEq = t => `<span class="hist-eq hist-${t.toLowerCase()}${gagnant && gagnant !== t ? ' perd' : ''}">${equipe(t)}</span>`;
    const entete = `<div class="hist-titre">${esc(titrePartie(x))}</div><div class="hist-date">${d}</div>
      <div class="hist-score">${nomEq('A')}<span class="hist-pts">${x.score_a}<span class="hist-sep">–</span>${x.score_b}</span>${nomEq('B')}</div>`;
    // Buts dans l'ordre, du premier au dernier, avec le score cumulé à droite
    let cumA = 0, cumB = 0;
    const lignes = ev.map(e => {
      if(e.team === 'A') cumA++; else cumB++;
      const t = e.team.toLowerCase();
      return `<div class="hist-but"><span class="hist-pastille hist-bg-${t}"></span>
        <span class="hist-but-txt"><b>${esc(nameOf(e.scorer_id))}</b> <span class="hist-${t}">(${equipe(e.team)})</span>${(e.assist_ids||[]).length ? `<span class="muted"> · passe : ${e.assist_ids.map(id => esc(nameOf(id))).join(', ')}</span>` : ''}</span>
        <span class="hist-cumul"><span class="${e.team === 'A' ? 'hist-a fort' : ''}">${cumA}</span>–<span class="${e.team === 'B' ? 'hist-b fort' : ''}">${cumB}</span></span></div>`;
    }).join('');
    return `<div class="hist${enModif ? ' log-edit' : ''}">${entete}
      ${enModif ? `
        <div style="margin-top:8px">${ev.length ? ev.map(e => butHTML(ligneBut(e), e.id, x.id)).join('') : '<div class="muted">Aucun but.</div>'}</div>
        <div class="actions">
          <button class="small" onclick="ajouterButTermine('${x.id}','A')">+ But ${equipe('A')}</button>
          <button class="small" onclick="ajouterButTermine('${x.id}','B')">+ But ${equipe('B')}</button>
        </div>
        <div class="actions"><button class="btn" onclick="editerMatchTermine(null)">Fin des modifications</button></div>`
      : `<div class="hist-buts">${lignes || '<div class="muted">Aucun but.</div>'}</div>
        ${staff ? `<div class="actions">
          <button class="small btn-edit" onclick="editerMatchTermine('${x.id}')">Modifier</button>
          <button class="small btn-rouge" onclick="supprimerMatchTermine('${x.id}')">Supprimer</button>
        </div>` : ''}`}
    </div>`;
  }).join('') : '<div class="muted">Aucun match terminé.</div>';
}
// Une ligne de but avec ses boutons Modifier / Supprimer (journal du match en cours ou match terminé)
function butHTML(texte, evId, matchId){
  const m = matchId ? `,'${matchId}'` : '';
  return `<div class="but-row"><span class="but-txt">${texte}</span><span class="but-btns">
    <button class="mini" onclick="modifierBut('${evId}'${m})">Modifier</button>
    <button class="mini rouge" onclick="supprimerBut('${evId}'${m})">Supprimer</button></span></div>`;
}
window.editerMatchTermine = id => { if(!isStaff()) return; histEdit = id; pending = null; renderMatch(); };
window.supprimerMatchTermine = async id => {
  if(!isStaff()) return;
  if(!confirm('Supprimer ce match terminé ? Ses buts et passes seront retirés des statistiques.')) return;
  const { error } = await sb.from('matches').delete().eq('id', id);
  if(error) return alert('Erreur : ' + error.message);
  if(histEdit === id) histEdit = null;
  await loadFinishedMatches(); renderMatch();
};
// Match terminé : le score suit toujours le nombre de buts enregistrés
async function recalculerScoreTermine(id){
  await loadFinishedMatches();
  const m = finishedMatches.find(x => x.id === id); if(!m) return;
  const ev = m.match_events || [];
  const a = ev.filter(e => e.team === 'A').length, b = ev.filter(e => e.team === 'B').length;
  if(a !== m.score_a || b !== m.score_b){
    const { error } = await sb.from('matches').update({ score_a: a, score_b: b }).eq('id', id);
    if(error) return alert('Erreur : ' + error.message);
    m.score_a = a; m.score_b = b;
  }
}
window.ajouterButTermine = (matchId, team) => {
  if(!isStaff()) return;
  pending = { team, scorer: null, assists: [], matchId };
  renderMatch(); $('picker').scrollIntoView({behavior:'smooth', block:'center'});
};
window.modifierBut = (evId, matchId) => {
  if(!isStaff()) return;
  if(matchId){
    const e = (finishedMatches.find(x => x.id === matchId)?.match_events || []).find(x => x.id === evId); if(!e) return;
    pending = { team: e.team, scorer: e.scorer_id, assists: [...(e.assist_ids || [])], editId: evId, matchId };
  } else {
    const e = S.events.find(x => x.id === evId); if(!e) return;
    pending = { team: e.team, scorer: e.scorerId, assists: [...e.assistIds], editId: evId };
  }
  renderMatch(); $('picker').scrollIntoView({behavior:'smooth', block:'center'});
};
window.supprimerBut = async (evId, matchId) => {
  if(!isStaff()) return;
  if(!confirm('Supprimer ce but ?')) return;
  const { error } = await sb.from('match_events').delete().eq('id', evId);
  if(error) return alert('Erreur : ' + error.message);
  if(pending?.editId === evId) pending = null;
  if(matchId){ await recalculerScoreTermine(matchId); renderMatch(); return; }
  await loadCurrentMatch();
  await enregistrerScore();
  renderMatch();
};
// Joueurs proposés dans le sélecteur : l'équipe du match en cours, ou l'alignement d'un match terminé
function joueursPourBut(){
  if(pending.matchId){
    const m = finishedMatches.find(x => x.id === pending.matchId);
    const ids = ((m && m.rosters) || {})[pending.team] || [];
    const liste = ids.length ? ids : S.players.map(p => p.id);
    return liste.map(id => ({ id, name: nameOf(id) })).sort((a,b) => a.name.localeCompare(b.name, 'fr'));
  }
  return sortEntries(S[pending.team].filter(e => pById(e.id))).map(e => pById(e.id)); // ignore un joueur retiré de la ligue
}
function nomEquipePending(){
  if(pending.matchId){
    const m = finishedMatches.find(x => x.id === pending.matchId);
    return m ? (pending.team === 'A' ? m.team_a : m.team_b) : pending.team;
  }
  return S.names[pending.team];
}
document.getElementById('finish-match').addEventListener('click', finishMatch);
function renderMatch(){
  syncEquipes();
  const canEdit = isStaff() && !!currentSeance;
  document.querySelectorAll('[data-goal], #finish-match').forEach(b => { b.disabled = !canEdit; });
  // Numéro de la partie en cours (ou à venir) si une partie est déjà terminée ce soir-là
  const finiesCeSoir = currentSeance ? finishedMatches.filter(y => y.seance_id === currentSeance.id).length : 0;
  $('match-seance').textContent = currentSeance
    ? 'Match : ' + seanceLabel(currentSeance) + (finiesCeSoir ? ' · Partie ' + (finiesCeSoir + 1) : '')
    : 'Aucun match. Crée-en un dans l’onglet Présences.';
  $('finish-match').textContent = finishArmed !== null ? 'Confirmer : terminer le match' : 'Terminer le match';
  renderHistory();
  $('sc-nameA').textContent = S.names.A; $('sc-nameB').textContent = S.names.B;
  $('sc-A').textContent = S.score.A; $('sc-B').textContent = S.score.B;
  $('lbl-A').textContent = S.names.A; $('lbl-B').textContent = S.names.B;

  if(pending){
    const ps = joueursPourBut();
    const titre = (pending.editId ? 'Modifier le but de ' : 'But pour ') + esc(nomEquipePending());
    $('picker').innerHTML = `
      <div class="card picker">
        <h3>${titre}</h3>
        ${pending.scorer===null ? `
          <div class="muted">1. Qui a marqué ?</div>
          <div>${ps.map(p=>`<span class="chip" onclick="pickScorer('${p.id}')">${numHTML(numeroOf(p.id))}${esc(p.name)}</span>`).join('')}</div>
          <div class="actions"><button class="small btn-rouge" onclick="cancelPick()">Annuler</button></div>
        ` : `
          <div class="muted">Buteur : <b style="color:var(--text)">${numHTML(numeroOf(pending.scorer))}${esc(nameOf(pending.scorer))}</b>
            <a href="#" class="txt-link" style="margin-left:8px;color:var(--ice)" onclick="event.preventDefault();changeScorer()">Changer</a></div>
          <div class="muted" style="margin-top:8px">2. Passeurs (0 à 2)</div>
          <div>${ps.filter(p=>p.id!==pending.scorer).map(p=>`
            <span class="chip ${pending.assists.includes(p.id)?'on':''}" onclick="toggleAssist('${p.id}')">${numHTML(numeroOf(p.id))}${esc(p.name)}</span>`).join('')}</div>
          <div class="actions">
            <button class="small btn-rouge" onclick="cancelPick()">Annuler</button>
            <button class="btn" onclick="confirmGoal()">${pending.editId ? 'Enregistrer le but' : 'Confirmer le but'}</button>
          </div>`}
      </div>`;
  } else { $('picker').innerHTML = ''; }

  const staff = isStaff();
  $('log').innerHTML = S.events.length ? [...S.events].reverse().map(e => {
    const texte = `<b style="color:${e.team==='A'?'var(--a)':'var(--b)'}">${esc(S.names[e.team])}</b> — but de ${esc(e.scorer)}`
      + (e.assists.length ? ' (passe : '+e.assists.map(esc).join(', ')+')' : ' (sans passe)')
      + `<span class="muted"> · ${esc(e.time)}</span>`;
    return staff ? `<div class="log">${butHTML(texte, e.id)}</div>` : `<div class="log">${texte}</div>`;
  }).join('')
    : '<div class="muted">Aucun but pour l\'instant.</div>';
}
document.querySelectorAll('[data-goal]').forEach(b => b.onclick = async () => {
  const t = b.dataset.goal;
  // Équipe vide en mémoire : on relit la base avant de conclure (équipes formées sur un autre appareil)
  if(!S[t].length) await refreshTeamsFromDb();
  if(!S[t].length){ alert('Aucun joueur dans cette équipe. Le capitaine ou un assistant doit d’abord former les équipes dans l’onglet Équipes.'); return; }
  pending = {team:t, scorer:null, assists:[]};
  renderMatch();
  $('picker').scrollIntoView({behavior:'smooth',block:'center'});
});
window.pickScorer = id => { pending.scorer = id; pending.assists = pending.assists.filter(x => x !== id); renderMatch(); };
window.changeScorer = () => { pending.scorer = null; renderMatch(); };
window.toggleAssist = id => {
  const i = pending.assists.indexOf(id);
  if(i>=0) pending.assists.splice(i,1);
  else if(pending.assists.length<2) pending.assists.push(id);
  else { alert('Maximum 2 passeurs.'); return; }
  renderMatch();
};
window.cancelPick = () => { pending=null; renderMatch(); };
window.confirmGoal = async () => {
  const team = pending.team;
  if(pending.editId){
    const { editId, matchId, scorer, assists } = pending;
    const { error } = await sb.from('match_events').update({ scorer_id: scorer, assist_ids: assists }).eq('id', editId);
    if(error) return alert('Erreur : ' + error.message);
    if(matchId) await loadFinishedMatches();
    else await loadCurrentMatch(); // relit aussi les buts ajoutés par l'autre appareil
    pending = null; renderMatch(); return;
  }
  if(pending.matchId){
    const { matchId, scorer, assists } = pending;
    const { error } = await sb.from('match_events').insert({ id: newUuid(), match_id: matchId, team, scorer_id: scorer, assist_ids: assists });
    if(error) return alert('Erreur : ' + error.message);
    await recalculerScoreTermine(matchId);
    pending = null; renderMatch(); return;
  }
  if(!(await ensureMatch())) return;
  const scorer = pending.scorer, assists = [...pending.assists];
  const evId = newUuid();
  const { error } = await sb.from('match_events').insert({ id: evId, match_id: S.matchId, team, scorer_id: scorer, assist_ids: assists });
  if(error) return alert('Erreur : ' + error.message);
  // Relit tous les buts (y compris ceux de l'autre appareil) ; le score en découle
  await loadCurrentMatch();
  await enregistrerScore();
  pending = null; renderMatch();
};
/* ---------- Partager les équipes en image ---------- */
// Image dessinée exprès pour Messenger : noms et positions seulement, jamais de cote (règle v19)
function imageEquipes(){
  const W = 1080, PAD = 48, GAP = 32, COL = (W - PAD * 2 - GAP) / 2;
  // L'image suit le thème : en mode clair, fond blanc et bandeaux en contour, pour l'imprimer sans gaspiller d'encre
  const clair = document.documentElement.dataset.theme === 'light';
  const C = clair
    ? { fond:'#ffffff', ligne:'#c5d7ea', texte:'#10243b', gris:'#48617e', logo:'#0a639e', A:'#2563eb', B:'#dc2626' }
    : { fond:'#0b1420', ligne:'#26405f', texte:'#eaf2fb', gris:'#8ea6c2', logo:'#7fd3ff', A:'#3b82f6', B:'#ef4444' };
  const POLICE = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  // Remplaçant : astérisque à droite du nom (légende en pied de page)
  const estRemp = e => !!pById(e.id) && statutOf(pById(e.id)) === 'Remplaçant';
  const nom = e => ((pById(e.id) && pById(e.id).name) || 'Joueur retiré') + (estRemp(e) ? ' *' : '');
  const avecRemp = [...S.A, ...S.B].some(e => e && estRemp(e));
  const sections = key => {
    const g = slotGrid(key);
    const n = arr => arr.filter(Boolean).map(nom);
    return [
      ['Ligne 1', n(g.Attaquant.slice(0, 3))],
      ['Ligne 2', n(g.Attaquant.slice(3, 6))],
      ['Défense · paire 1', n(g['Défenseur'].slice(0, 2))],
      ['Défense · paire 2', n(g['Défenseur'].slice(2, 4))],
      ['Gardien', n(g.Gardien)],
      ['En surplus', S[key].filter(e => e.slot == null).map(nom)]
    ].filter(([, noms]) => noms.length);
  };
  const eq = { A: sections('A'), B: sections('B') };
  // Hauteur : en-tête + bandeau d'équipe + sections (titre + une ligne par nom)
  const H_TITRE = 30, H_NOM = 40, ESP = 18;
  const hauteurCol = secs => secs.reduce((h, [, noms]) => h + H_TITRE + noms.length * H_NOM + ESP, 0);
  const HAUT = 170, BANDEAU = 64, PIED = 70;
  const H = HAUT + BANDEAU + 24 + Math.max(hauteurCol(eq.A), hauteurCol(eq.B), H_NOM) + PIED;

  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const arrondi = (px, py, w, h, r) => { x.beginPath(); x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + h, r);
    x.arcTo(px + w, py + h, px, py + h, r); x.arcTo(px, py + h, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath(); };
  const couper = (txt, max) => { if(x.measureText(txt).width <= max) return txt;
    while(txt.length > 1 && x.measureText(txt + '…').width > max) txt = txt.slice(0, -1); return txt + '…'; };

  x.fillStyle = C.fond; x.fillRect(0, 0, W, H);
  // En-tête : application et ligue, puis le match
  x.fillStyle = C.logo; x.beginPath(); x.arc(PAD + 9, 62, 9, 0, Math.PI * 2); x.fill();
  x.textBaseline = 'middle'; x.fillStyle = clair ? C.texte : C.gris; x.font = `600 26px ${POLICE}`;
  x.fillText(couper('Flair Play · ' + ($('lg-name').textContent || ''), W - PAD * 2 - 30), PAD + 30, 62);
  x.fillStyle = C.texte; x.font = `800 42px ${POLICE}`;
  const titre = currentSeance ? (currentSeance.nom || 'Match') + (currentSeance.debut ? ' · ' + fmtDT(currentSeance.debut) : '') : 'Équipes';
  x.fillText(couper(titre, W - PAD * 2), PAD, 122);

  ['A', 'B'].forEach((k, i) => {
    const px = PAD + i * (COL + GAP);
    let py = HAUT;
    // Bandeau coloré avec le nom de l'équipe
    if(clair){ x.strokeStyle = C[k]; x.lineWidth = 4; arrondi(px + 2, py + 2, COL - 4, BANDEAU - 4, 14); x.stroke(); }
    else { x.fillStyle = C[k]; arrondi(px, py, COL, BANDEAU, 16); x.fill(); }
    x.fillStyle = clair ? C[k] : '#ffffff'; x.font = `800 32px ${POLICE}`;
    x.fillText(couper(S.names[k] || ('Équipe ' + k), COL - 40), px + 20, py + BANDEAU / 2);
    py += BANDEAU + 24;
    eq[k].forEach(([sec, noms]) => {
      x.fillStyle = C.gris; x.font = `700 22px ${POLICE}`;
      x.fillText(sec.toUpperCase(), px + 4, py + H_TITRE / 2); py += H_TITRE;
      noms.forEach(n => {
        x.fillStyle = C[k]; x.beginPath(); x.arc(px + 12, py + H_NOM / 2, 6, 0, Math.PI * 2); x.fill();
        x.fillStyle = C.texte; x.font = `600 30px ${POLICE}`;
        // Un nom trop long est coupé sans perdre l'astérisque
        const ast = n.endsWith(' *') ? ' *' : '';
        x.fillText(ast ? couper(n.slice(0, -2), COL - 40 - x.measureText(ast).width) + ast : couper(n, COL - 40), px + 30, py + H_NOM / 2); py += H_NOM;
      });
      py += ESP;
    });
    if(!eq[k].length){ x.fillStyle = C.gris; x.font = `600 28px ${POLICE}`; x.fillText('Aucun joueur', px + 4, py + H_NOM / 2); }
  });
  // Pied de page
  x.strokeStyle = C.ligne; x.lineWidth = 2; x.beginPath(); x.moveTo(PAD, H - PIED + 10); x.lineTo(W - PAD, H - PIED + 10); x.stroke();
  x.fillStyle = C.gris; x.font = `500 22px ${POLICE}`; x.fillText('flairplay.dweb.ca', PAD, H - PIED / 2 + 6);
  if(avecRemp){ x.textAlign = 'right'; x.fillText('* Remplaçant', W - PAD, H - PIED / 2 + 6); x.textAlign = 'left'; }
  return cv;
}
// Conversion synchrone : le partage doit rester dans le même geste de l'utilisateur (exigence de Safari sur iPhone)
function dataUrlVersBlob(url){
  const bin = atob(url.split(',')[1]); const u8 = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([u8], { type: 'image/png' });
}
// Téléphone : feuille de partage (Messenger) ; ordinateur : copie de l'image ; sinon : téléchargement
window.partagerEquipes = async () => {
  if(!(isStaff() || isSuperAdmin)) return;
  if(!S.A.length && !S.B.length) return say('share-msg', 'Forme d’abord les équipes.', false);
  const blob = dataUrlVersBlob(imageEquipes().toDataURL('image/png'));
  const nomFichier = 'equipes-' + (currentSeance?.date_seance || 'match') + '.png';
  const fichier = new File([blob], nomFichier, { type: 'image/png' });
  const tactile = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  if(tactile && navigator.canShare && navigator.canShare({ files: [fichier] })){
    try{ await navigator.share({ files: [fichier], title: 'Équipes' }); say('share-msg', 'Image prête : choisis la conversation Messenger.', true); return; }
    catch(e){ if(e.name === 'AbortError') return; }
  }
  if(navigator.clipboard && window.ClipboardItem){
    try{
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return say('share-msg', 'Image copiée : colle-la (Ctrl+V) dans la conversation Messenger.', true);
    }catch(e){}
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = nomFichier; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say('share-msg', 'Image téléchargée : ajoute-la à la conversation Messenger.', true);
};

/* ---------- sauvegarde ---------- */
// Sauvegarde complète de la ligue ouverte (lue dans la base)
async function buildBackup(){
  const lid = currentLeague.id;
  const q = r => { if(r.error) throw new Error(r.error.message); return r.data; };
  const league = q(await sb.from('leagues').select('name,cible,calibre_min,calibre_max,description,logo').eq('id', lid).single());
  // « * » : numéro de chandail (v25) compris s'il existe
  const lps = q(await sb.from('league_players').select('*,players(name,sexe)').eq('league_id', lid));
  const saisons = q(await sb.from('saisons').select('id,nom,date_debut,date_fin').eq('league_id', lid));
  const saison_membres = saisons.length ? q(await sb.from('saison_membres').select('saison_id,player_id,statut').in('saison_id', saisons.map(x => x.id))) : [];
  // Équipes de la saison (v24) : lues sans bloquer l'export si la table n'existe pas encore
  const saison_equipes = saisons.length ? ((await sb.from('saison_equipes').select('saison_id,actif,equipes').in('saison_id', saisons.map(x => x.id))).data || []) : [];
  const seances = q(await sb.from('seances').select('id,saison_id,nom,date_seance').eq('league_id', lid));
  const sIds = seances.map(x => x.id);
  const presences = sIds.length ? q(await sb.from('presences').select('seance_id,player_id,present').in('seance_id', sIds)) : [];
  const matches = q(await sb.from('matches')
    .select('id,seance_id,saison_id,status,team_a,team_b,score_a,score_b,played_at,rosters,match_events(id,team,scorer_id,assist_ids,created_at)')
    .eq('league_id', lid));
  // Joueurs : ceux de la ligue, plus ceux qui ont des buts ou des matchs (même retirés de la ligue)
  const players = new Map();
  lps.forEach(r => players.set(r.player_id, { id: r.player_id, name: r.players?.name, sexe: r.players?.sexe,
    inLeague: true, statut: r.statut, ratings: r.ratings || {}, forces: r.forces || [], faiblesses: r.faiblesses || [],
    numero: r.numero ?? null }));
  const refIds = new Set();
  matches.forEach(m => {
    Object.values(m.rosters || {}).flat().forEach(id => refIds.add(id));
    m.match_events.forEach(ev => { if(ev.scorer_id) refIds.add(ev.scorer_id); (ev.assist_ids || []).forEach(id => refIds.add(id)); });
  });
  const missing = [...refIds].filter(id => !players.has(id));
  if(missing.length){
    const { data: found } = await sb.from('players').select('id,name,sexe').in('id', missing);
    (found || []).forEach(p => players.set(p.id, { id: p.id, name: p.name, sexe: p.sexe, inLeague: false, ratings: {}, forces: [], faiblesses: [] }));
    missing.filter(id => !players.has(id)).forEach(id => players.set(id, { id, name: 'Joueur retiré', sexe: null, inLeague: false, ratings: {}, forces: [], faiblesses: [] }));
  }
  // version 3 : saisons et effectifs par saison (v23), équipes de la saison (v24). Les paiements ne sont pas exportés.
  return { app: APP_NAME, version: 3, exportedAt: new Date().toISOString(), league,
    players: [...players.values()], saisons, saison_membres, saison_equipes, seances, presences,
    matches: matches.map(({ match_events, ...m }) => ({ ...m, events: match_events })) };
}
async function insertChunks(table, rows, opts){
  for(let i = 0; i < rows.length; i += 200){
    const part = rows.slice(i, i + 200);
    const { error } = opts ? await sb.from(table).upsert(part, opts) : await sb.from(table).insert(part);
    if(error) throw new Error(table + ' : ' + error.message);
  }
}
// Restaure une sauvegarde complète dans une NOUVELLE ligue (rien n'est écrasé)
async function restoreBackup(d){
  const L = d.league;
  const { data: nl, error } = await sb.from('leagues').insert({
    name: L.name + ' (restaurée)', cible: L.cible, calibre_min: L.calibre_min, calibre_max: L.calibre_max,
    description: L.description || null, logo: L.logo || null
  }).select('id').single();
  if(error) throw error;
  const lid = nl.id;
  await insertChunks('players', d.players.map(p => ({ id: p.id, name: p.name || 'Joueur', sexe: p.sexe || null,
    ratings: p.ratings || {}, forces: p.forces || [], faiblesses: p.faiblesses || [] })), { onConflict: 'id', ignoreDuplicates: true });
  await insertChunks('league_players', d.players.filter(p => p.inLeague).map(p => ({ league_id: lid, player_id: p.id,
    statut: p.statut === 'Remplaçant' ? 'Remplaçant' : 'Régulier', ratings: p.ratings || {}, forces: p.forces || [], faiblesses: p.faiblesses || [],
    // numéro de chandail (v25) : seulement s'il est dans le fichier
    ...(Number.isInteger(p.numero) && p.numero >= 0 && p.numero <= 99 ? { numero: p.numero } : {}) })));
  // Saisons : celles du fichier (version 3), sinon la « Première saison » créée avec la ligue, qui reçoit tout
  const { data: auto } = await sb.from('saisons').select('id').eq('league_id', lid);
  const premiere = auto && auto[0] ? auto[0].id : null;
  const saMap = {};
  for(const x of (d.saisons || [])){
    const { data: nid, error: es } = await sb.rpc('creer_saison', { p_league: lid, p_nom: x.nom, p_debut: x.date_debut, p_fin: x.date_fin });
    if(es) throw new Error('saisons : ' + es.message);
    saMap[x.id] = nid;
  }
  if(Object.keys(saMap).length && premiere) await sb.from('saisons').delete().eq('id', premiere);
  const saisonDe = id => saMap[id] || premiere;
  const dansLigue = new Set(d.players.filter(p => p.inLeague).map(p => p.id));
  const membres = d.saison_membres ? d.saison_membres.filter(m => saMap[m.saison_id] && dansLigue.has(m.player_id))
      .map(m => ({ saison_id: saMap[m.saison_id], player_id: m.player_id, statut: m.statut === 'Remplaçant' ? 'Remplaçant' : 'Régulier' }))
    : premiere ? d.players.filter(p => p.inLeague).map(p => ({ saison_id: premiere, player_id: p.id, statut: p.statut === 'Remplaçant' ? 'Remplaçant' : 'Régulier' })) : [];
  await insertChunks('saison_membres', membres);
  // Équipes de la saison (fichier v24 et plus), seulement les joueurs restaurés dans la ligue
  const eqRows = (d.saison_equipes || []).filter(x => saMap[x.saison_id]).map(x => {
    const e = normEq(x.equipes), garde = arr => arr.filter(y => y && dansLigue.has(y.id));
    return { saison_id: saMap[x.saison_id], actif: !!x.actif, equipes: { A: garde(e.A), B: garde(e.B), names: e.names } };
  });
  if(eqRows.length) await insertChunks('saison_equipes', eqRows);
  const sMap = {};
  const seanceRows = d.seances.map(x => { const id = newUuid(); sMap[x.id] = id; return { id, league_id: lid, saison_id: saisonDe(x.saison_id), nom: x.nom || null, date_seance: x.date_seance }; });
  await insertChunks('seances', seanceRows);
  await insertChunks('presences', d.presences.filter(x => sMap[x.seance_id]).map(x => ({ seance_id: sMap[x.seance_id], player_id: x.player_id, present: !!x.present })));
  const mMap = {};
  const matchRows = d.matches.map(m => { const id = newUuid(); mMap[m.id] = id; return { id, league_id: lid, seance_id: sMap[m.seance_id] || null, saison_id: saisonDe(m.saison_id),
    status: m.status === 'en_cours' ? 'en_cours' : 'termine', team_a: m.team_a, team_b: m.team_b, score_a: m.score_a || 0, score_b: m.score_b || 0,
    played_at: m.played_at, rosters: m.rosters || {A:[], B:[]} }; });
  await insertChunks('matches', matchRows);
  const evRows = [];
  d.matches.forEach(m => (m.events || []).forEach(ev => evRows.push({ id: newUuid(), match_id: mMap[m.id], team: ev.team,
    scorer_id: ev.scorer_id || null, assist_ids: ev.assist_ids || [], created_at: ev.created_at })));
  await insertChunks('match_events', evRows);
  return lid;
}
window.exportBackup = async () => {
  if(!isSuperAdmin) return;
  $('sauv-msg').textContent = 'Préparation de la sauvegarde…';
  try{
    const data = await buildBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = APP_SLUG + '-' + (currentLeague.name || 'ligue').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() + '-' + new Date().toISOString().slice(0,10) + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('sauv-msg').textContent = 'Sauvegarde téléchargée.';
  }catch(err){ $('sauv-msg').textContent = 'Erreur : ' + err.message; }
};
$('btn-export').onclick = () => exportBackup();
// Export des joueurs seulement (format lisible par « Importer un fichier » dans une autre ligue)
window.exportPlayers = () => {
  if(!isSuperAdmin) return;
  const data = { app: APP_NAME, version: 1, exportedAt: new Date().toISOString(),
    players: S.players.map(p => ({ name: p.name, sexe: p.sexe || null, statut: statutOf(p), ratings: p.ratings, forces: p.forces, faiblesses: p.faiblesses })) };
  const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = APP_SLUG + '-joueurs-' + (currentLeague.name || 'ligue').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase() + '-' + new Date().toISOString().slice(0,10) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('sauv-msg').textContent = 'Liste des joueurs téléchargée (' + S.players.length + ' joueur(s)).';
};
$('btn-export-players').onclick = () => exportPlayers();
$('btn-import').onclick = () => $('imp-file').click();
$('imp-file').onchange = e => {
  const file = e.target.files[0]; if(!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    let d = null;
    try{ d = JSON.parse(reader.result); }catch(err){ d = null; }
    e.target.value = '';
    if(!d){ alert('Ce fichier n\'est pas une sauvegarde ' + APP_NAME + ' valide.'); return; }
    if((d.version === 2 || d.version === 3) && d.league){
      if(!isSuperAdmin){ alert('La restauration complète est réservée au super admin. Tu peux importer un fichier de joueurs dans une ligue dont tu es admin.'); return; }
      if(!confirm('Restaurer cette sauvegarde dans une nouvelle ligue ? Rien de l\'existant ne sera modifié.')) return;
      try{
        const lid = await restoreBackup(d);
        await loadMyLeagues();
        alert('Sauvegarde restaurée dans « ' + d.league.name + ' (restaurée) ».');
        openLeague(lid);
      }catch(err){ alert('Restauration impossible : ' + err.message); }
      return;
    }
    // Ancien format (joueurs seulement) : ajoutés à la ligue ouverte
    try{
      if(!Array.isArray(d.players)) throw new Error('format');
      if(!isSuperAdmin) throw new Error('admin');
      $('sauv-msg').textContent = 'Import en cours…';
      let added = 0, skipped = 0;
      const existing = new Set((S.ligue && S.ligue.length ? S.ligue : S.players).map(p => p.name.trim().toLowerCase()));
      for(const raw of d.players){
        const p = normalizePlayer(raw);
        if(existing.has(p.name.trim().toLowerCase())){ skipped++; continue; }
        const pid = newUuid();
        const { error: e1 } = await sb.from('players').insert({ id: pid, name: p.name, sexe: p.sexe, ratings: p.ratings, forces: p.forces, faiblesses: p.faiblesses });
        if(e1) throw e1;
        const { error: e2 } = await sb.from('league_players').insert({ league_id: currentLeague.id, player_id: pid, statut: p.statut, ratings: p.ratings, forces: p.forces, faiblesses: p.faiblesses });
        if(e2) throw e2;
        // Ajouté aussi à la saison affichée
        if(currentSaison){ const { error: e3 } = await sb.from('saison_membres').insert({ saison_id: currentSaison.id, player_id: pid, statut: p.statut }); if(e3) throw e3; }
        existing.add(p.name.trim().toLowerCase()); added++;
      }
      await loadLeaguePlayers(); resetForm(); renderPlayers(); renderTeams();
      $('sauv-msg').textContent = 'Import réussi : ' + added + ' joueur(s) ajouté(s)' + (skipped ? ', ' + skipped + ' ignoré(s) (déjà présents)' : '') + '.';
    }catch(err){
      $('sauv-msg').textContent = err.message === 'admin' ? 'Seul le super admin peut importer des joueurs.'
        : 'Import impossible : ce fichier n\'est pas une sauvegarde ' + APP_NAME + ' valide, ou une erreur est survenue.';
    }
  };
  reader.readAsText(file);
};

/* ---------- ligues ---------- */
const LIGUES_KEY = 'flair-play-ligues';
let currentLeague = null;
let delLeagueArm = null;
let pendingLogo = null;   // logo choisi dans le formulaire (data URL, redimensionné)
let DEFAULT_LOGO = '';    // logo SVG par défaut de la carte de ligue
function readLogo(file){
  const r = new FileReader();
  r.onload = () => {
    const img = new Image();
    img.onload = () => {
      const s = 160, c = document.createElement('canvas');
      c.width = s; c.height = s;
      const k = Math.max(s/img.width, s/img.height), w = img.width*k, h = img.height*k;
      c.getContext('2d').drawImage(img, (s-w)/2, (s-h)/2, w, h);
      pendingLogo = c.toDataURL('image/png');
      $('c-logo-prev').src = pendingLogo; $('c-logo-prev').style.display = 'block';
    };
    img.src = r.result;
  };
  r.readAsDataURL(file);
}
function freshState(){ return {players:[], traits:[], A:[], B:[], names:{A:'Équipe A',B:'Équipe B'}, events:[], score:{A:0,B:0}, presence:{}, matches:[]}; }
function loadLigues(){ try{ return JSON.parse(localStorage.getItem(LIGUES_KEY)) || []; }catch(e){ return []; } }
function saveLigues(a){ try{ localStorage.setItem(LIGUES_KEY, JSON.stringify(a)); }catch(e){} }
/* ---------- Supabase : connexion, invitations, ligues ---------- */
// Deux projets Supabase : la production seulement sur le domaine public, le développement partout ailleurs.
// Par défaut, toute adresse inconnue va en développement : un test ne peut pas toucher la production par erreur.
const SUPA_ENVS = {
  prod: { url: 'https://uwuewqmaouyhezhatsgh.supabase.co', key: 'sb_publishable_QMGBoG0B_y6M5iiAYtRDAQ_dgftKSiu' },
  dev:  { url: 'https://ifzsicsncdjfbsrshxef.supabase.co', key: 'sb_publishable_gZte0IzcCGo3BZ4rq1yltw_byuX7BxO' },
};
const SUPA_ENV = location.hostname === 'flairplay.dweb.ca' ? 'prod' : 'dev';
const SUPA_URL = SUPA_ENVS[SUPA_ENV].url;
const SUPA_KEY = SUPA_ENVS[SUPA_ENV].key;
if(SUPA_ENV === 'dev'){
  const envBanner = document.createElement('div');
  envBanner.className = 'env-banner';
  envBanner.textContent = 'DÉVELOPPEMENT';
  document.body.prepend(envBanner);
}
let sb = null;
let currentUser = null;
let isSuperAdmin = false;   // l'import (restauration) est réservé au super admin
let inviteToken = new URLSearchParams(location.search).get('invite');
let leagueCache = [];
let badgeTimer = null;
let editingLeagueId = null;     // id de la ligue en cours de modification, sinon null
let editingFromLeague = false;
const say = (id, text, ok) => { const el = $(id); el.textContent = text; el.className = 'msg ' + (ok ? 'msg-ok' : 'msg-err'); };
function showView(v){
  ['view-auth','view-home','view-league','view-roadmap'].forEach(id => $(id).classList.toggle('hidden', id!=='view-'+v));
  // connecte : menu latéral sur grand écran ; vue-ligue : onglets de la ligue dans le menu et barre du bas
  document.body.classList.toggle('connecte', v !== 'auth');
  document.body.classList.toggle('vue-ligue', v === 'league');
  toggleMenu(false);
}
function showOnlyCard(id){
  ['auth-card','reset-card','org-card','join-card','wait-card'].forEach(x => $(x).classList.toggle('hidden', x!==id));
  // Présentation bêta et contact : seulement sur la page de connexion normale (pas sur une invitation)
  $('beta-card').classList.toggle('hidden', id !== 'auth-card' || !!inviteToken);
}
function clearInviteUrl(){ try{ history.replaceState(null, '', location.pathname); }catch(e){} }

async function boot(){
  if(!window.supabase){ showView('auth'); showOnlyCard('auth-card'); say('auth-msg', 'La bibliothèque Supabase ne s’est pas chargée. Vérifie ta connexion internet, puis recharge la page.', false); return; }
  sb = window.supabase.createClient(SUPA_URL, SUPA_KEY);
  // Retour depuis le courriel de réinitialisation : choisir un nouveau mot de passe
  if(location.hash.includes('type=recovery')){
    const { data: rs } = await sb.auth.getSession();
    if(rs.session){ showView('auth'); showOnlyCard('reset-card'); return; }
  }
  const { data } = await sb.auth.getSession();
  if(data.session){ currentUser = data.session.user; return afterLogin(); }
  showAuth();
}
window.forgotPassword = async () => {
  const email = $('a-email').value.trim();
  if(!email) return say('auth-msg', 'Écris ton courriel dans la case ci-dessus, puis clique à nouveau sur « Mot de passe oublié ».', false);
  const redirectTo = location.origin + location.pathname;
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
  if(error) return say('auth-msg', messageConnexion(error), false);
  say('auth-msg', 'Si un compte existe pour ce courriel, un lien de réinitialisation vient d’être envoyé. Vérifie aussi tes pourriels.', true);
};
// Nouveau mot de passe tapé deux fois : renvoie le message d'erreur, ou '' si tout est bon
function erreurMotDePasse(pass, pass2){
  if(pass.length < 8) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if(pass !== pass2) return 'Les deux mots de passe ne sont pas identiques.';
  return '';
}
window.setNewPassword = async () => {
  const pass = $('r-pass').value;
  const err = erreurMotDePasse(pass, $('r-pass2').value);
  if(err) return say('r-msg', err, false);
  const { error } = await sb.auth.updateUser({ password: pass });
  if(error) return say('r-msg', 'Erreur : ' + error.message, false);
  $('r-pass').value = ''; $('r-pass2').value = '';
  try{ history.replaceState(null, '', location.pathname + location.search); }catch(e){}
  const { data } = await sb.auth.getSession();
  currentUser = data.session?.user || null;
  showOnlyCard('auth-card');
  afterLogin();
};

// Carte de connexion, deux modes : connexion, ou création de compte (lien d'invitation seulement)
let authCreation = false;
function modeAuth(creation){
  authCreation = creation;
  $('auth-title').textContent = creation ? 'Créer mon compte' : 'Connexion';
  $('a-pass').autocomplete = creation ? 'new-password' : 'current-password';
  $('a-pass2').value = '';
  $('a-pass2-box').classList.toggle('hidden', !creation);
  $('btn-signup').classList.toggle('hidden', !creation);
  $('btn-signin').classList.toggle('hidden', creation);
  $('auth-oubli').classList.toggle('hidden', creation);
  $('auth-switch-lien').textContent = creation ? 'J’ai déjà un compte : me connecter' : 'Créer un compte';
  $('auth-msg').textContent = '';
}
function showAuth(){
  showView('auth'); showOnlyCard('auth-card');
  modeAuth(!!inviteToken);
  $('auth-switch').classList.add('hidden');
  $('inv-banner').textContent = '';
  if(inviteToken) loadInviteBanner();
}
async function loadInviteBanner(){
  const { data, error } = await sb.rpc('get_invitation', { p_token: inviteToken });
  const inv = data && data[0];
  // Invitation inutilisable : connexion seulement
  if(error || !inv){ modeAuth(false); $('inv-banner').textContent = 'Ce lien d’invitation est introuvable.'; return; }
  if(!inv.valid){ modeAuth(false); $('inv-banner').textContent = 'Ce lien d’invitation n’est plus valide (expiré ou désactivé).'; return; }
  $('inv-banner').textContent = inv.kind === 'organisateur'
    ? 'Tu as été invité à devenir organisateur. Crée ton compte, ou connecte-toi si tu en as déjà un, pour accepter.'
    : `Tu as été invité à rejoindre ${inv.saison_nom ? `la saison « ${inv.saison_nom} » de ` : ''}la ligue « ${inv.league_name} ». Crée ton compte, ou connecte-toi si tu en as déjà un.`;
  $('auth-switch').classList.remove('hidden');
}

// Messages de connexion de Supabase (en anglais) traduits pour les joueurs
function messageConnexion(error){
  const m = (error && error.message) || '';
  if(/email not confirmed/i.test(m)) return 'Ton courriel n’est pas encore confirmé. Clique sur le lien reçu par courriel (vérifie aussi les indésirables), puis réessaie.';
  if(/invalid login credentials/i.test(m)) return 'Courriel ou mot de passe incorrect.';
  if(/already registered|already been registered/i.test(m)) return 'Un compte existe déjà avec ce courriel. Connecte-toi plutôt (ou utilise « Mot de passe oublié »).';
  if(/rate limit|too many/i.test(m)) return 'Trop de tentatives en peu de temps. Réessaie dans quelques minutes.';
  if(/password should be|password is too short|weak password/i.test(m)) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if(/invalid email|unable to validate email/i.test(m)) return 'Cette adresse courriel n’est pas valide.';
  return 'Erreur : ' + m;
}
async function signIn(){
  say('auth-msg', 'Connexion en cours…', true);
  const { error } = await sb.auth.signInWithPassword({ email: $('a-email').value.trim(), password: $('a-pass').value });
  if(error) return say('auth-msg', messageConnexion(error), false);
  $('a-pass').value = '';
  const { data } = await sb.auth.getSession();
  currentUser = data.session?.user || null;
  afterLogin();
}
async function signUp(){
  if(!inviteToken) return say('auth-msg', 'Un compte se crée seulement avec une invitation.', false);
  const email = $('a-email').value.trim(), password = $('a-pass').value;
  const err = erreurMotDePasse(password, $('a-pass2').value);
  if(err) return say('auth-msg', err, false);
  say('auth-msg', 'Création du compte…', true);
  // Après le clic de confirmation dans le courriel, Supabase ramène le joueur sur son invitation
  // (connecté, directement au formulaire de sa fiche). Permis par la règle https://flairplay.dweb.ca/** de Supabase.
  const emailRedirectTo = location.origin + location.pathname + '?invite=' + encodeURIComponent(inviteToken);
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo } });
  if(error) return say('auth-msg', messageConnexion(error), false);
  $('a-pass').value = ''; $('a-pass2').value = '';
  if(!data.session) return say('auth-msg', 'Compte créé ! Ouvre le courriel de confirmation que tu viens de recevoir (vérifie aussi les indésirables) : le lien te ramènera ici pour terminer ton inscription.', true);
  currentUser = data.session.user;
  afterLogin();
}
window.signOut = async () => {
  await sb.auth.signOut();
  try{ Object.keys(sessionStorage).filter(k => k.startsWith('fp-pa-alerte-')).forEach(k => sessionStorage.removeItem(k)); }catch(e){}
  currentUser = null; myName = null; renderWho(); leagueCache = []; currentLeague = null;
  showAuth();
};

let myName = null;   // nom de la fiche de la personne connectée (sinon on affiche le courriel)
let myQuota = null;  // rôle, quota et ligues créées par la personne connectée
function renderWho(){
  const mail = currentUser?.email || '';
  document.querySelectorAll('[data-who]').forEach(el => {
    el.innerHTML = (myName || mail) ? `Bonjour, <b>${esc(myName || mail)}</b>` : '';
  });
}
async function loadProfile(){
  const { data } = await sb.from('profiles').select('role').eq('id', currentUser.id).maybeSingle();
  isSuperAdmin = data?.role === 'super_admin';
  $('home-restore').classList.toggle('hidden', !isSuperAdmin);
  const { data: me } = await sb.from('players').select('name').eq('user_id', currentUser.id).maybeSingle();
  myName = me?.name || null;
  renderWho();
  await loadQuota();
}
async function loadQuota(){
  const { data } = await sb.rpc('mon_quota');
  myQuota = data?.[0] || null;
  renderQuota();
}
function canCreateLeague(){
  return isSuperAdmin || (!!myQuota && myQuota.role === 'organisateur' && myQuota.utilisees < myQuota.max_ligues);
}
function renderQuota(){
  $('btn-new-league').classList.toggle('hidden', !canCreateLeague());
  $('btn-invit-admin').classList.toggle('hidden', !isSuperAdmin);
  $('home-quota').textContent = (!isSuperAdmin && myQuota && myQuota.role === 'organisateur')
    ? `Ligues créées : ${myQuota.utilisees} / ${myQuota.max_ligues}` : '';
}
async function afterLogin(){
  if(!currentUser) return showAuth();
  await loadProfile();
  if(inviteToken && await handleInvite()) return;
  // Lien direct : #ligue=ID&onglet=presences
  const h = new URLSearchParams(location.hash.replace(/^#/, ''));
  if(h.get('ligue')){
    await openLeague(h.get('ligue'));
    if(currentLeague && h.get('onglet')) ouvrirOngletLien(h.get('onglet'));
    return;
  }
  showHome();
}
// Onglet d'un lien direct. Gestion : onglet=gestion (Accès), onglet=gestion-reglages (Réglages, capitaine) ;
// onglet=acces (ancien nom) et onglet=gestion-acces mènent aussi à Accès. Gestion : staff seulement.
function ouvrirOngletLien(o){
  if(o === 'acces' || o === 'gestion-acces' || o === 'gestion'){ geSous = 'acces'; o = 'gestion'; }
  else if(o === 'gestion-reglages'){ geSous = 'reglages'; o = 'gestion'; }
  if(!['joueurs','presences','equipes','match','stats','paiements','gestion'].includes(o)) return;
  if(o === 'gestion' && !isStaff()) return;
  showTab(o);
}
// Met l'adresse à jour pour garder la ligue et l'onglet courants (utile en favori)
function setDeepLink(tab){
  if(!currentLeague) return;
  try{ history.replaceState(null, '', location.pathname + location.search + '#ligue=' + currentLeague.id + '&onglet=' + tab); }catch(e){}
}
async function handleInvite(){
  const { data, error } = await sb.rpc('get_invitation', { p_token: inviteToken });
  const inv = data && data[0];
  // Joueur déjà dans la saison du lien (v20, v23) : on l'y amène directement, même si le lien a expiré
  if(inv && inv.kind === 'joueur' && inv.deja_membre && inv.league_id){
    inviteToken = null; clearInviteUrl();
    await openLeague(inv.league_id, inv.saison_id);
    if(currentLeague) return true;
  }
  if(error || !inv || !inv.valid){ inviteToken = null; clearInviteUrl(); return false; }
  // Demande déjà envoyée, pas encore approuvée : accueil, où elle s'affiche dans « Demandes en attente »
  if(inv.kind === 'joueur' && inv.demande_en_attente){
    inviteToken = null; clearInviteUrl();
    await showHome();
    say('home-msg', `Ta demande pour ${inv.saison_nom ? `la saison « ${inv.saison_nom} » de ` : ''}« ${inv.league_name} » est déjà envoyée. Le capitaine ou un assistant doit l’approuver.`, true);
    return true;
  }
  showView('auth');
  if(inv.kind === 'organisateur'){ $('org-fields').classList.toggle('hidden', inv.has_fiche); showOnlyCard('org-card'); return true; }
  $('join-title').textContent = inv.saison_nom ? `Rejoindre la saison « ${inv.saison_nom} » de « ${inv.league_name} »` : `Rejoindre « ${inv.league_name} »`;
  // Déjà joueur de la ligue : formulaire court, seulement le statut pour cette saison (cotes gardées)
  $('join-note').classList.toggle('hidden', !inv.membre_ligue);
  $('j-fiche').classList.toggle('hidden', inv.has_fiche);
  $('j-ratings').classList.toggle('hidden', inv.has_fiche);
  $('j-contact').classList.toggle('hidden', inv.has_fiche);
  // Nouvelle fiche : courriel du compte proposé par défaut (le joueur peut le changer ou l'effacer)
  $('jp-mail').value = inv.has_fiche ? '' : (currentUser.email || '');
  showOnlyCard('join-card');
  return true;
}
window.acceptOrganisateur = async () => {
  const { error } = await sb.rpc('accept_invitation', { p_token: inviteToken });
  if(error) return say('org-msg', 'Erreur : ' + error.message, false);
  const name = $('org-name').value.trim();
  inviteToken = null; clearInviteUrl();
  await loadProfile();
  if(name){
    const { error: e2 } = await sb.from('players').insert({ user_id: currentUser.id, name, sexe: $('org-sexe').value, ratings: {}, forces: [], faiblesses: [] });
    if(e2){ console.warn('Fiche non créée', e2); return showHome(); }
    // La fiche exige au moins une position : on y envoie tout de suite
    await showMyFiche();
    return say('mf-msg', 'Ta fiche est créée. Coche au moins une position pour la terminer.', false);
  }
  showHome();
};
/* ---------- Toutes les ligues (super admin) ---------- */
async function loadAllLeagues(){
  const box = $('all-leagues');
  if(!isSuperAdmin){ box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  const { data, error } = await sb.rpc('toutes_les_ligues');
  if(error){ box.innerHTML = `<div class="card warn">Erreur : ${esc(error.message)}</div>`; return; }
  const mine = currentUser?.id;
  const autres = (data || []).filter(l => l.cree_par !== mine);
  box.innerHTML = `<h3 class="rm-title" style="margin:16px 0 8px;font-size:17px">Ligues créées par les admins</h3>` + (autres.length
    ? autres.map(l => `
      <div class="card">
        <div class="lg-name" style="font-size:18px">${esc(l.nom)}</div>
        <div class="muted" style="margin:6px 0">Niveau cible <b style="color:var(--text)">${esc(l.cible)}</b> · ${l.nb_joueurs} joueur(s) · créée le ${new Date(l.cree_le).toLocaleDateString('fr-CA')}</div>
        <div class="muted" style="font-size:14px">Admin : <b style="color:var(--text)">${esc(l.courriel || 'inconnu')}</b></div>
        <div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" onclick="openLeague('${l.id}')">Ouvrir</button></div>
      </div>`).join('')
    : '<div class="card muted">Aucune ligue créée par un autre admin pour l’instant.</div>');
}
// Sections de la vue « Mes ligues » : une seule visible à la fois
function showHomeSection(id){
  ['home-list','home-create','home-invit','home-fiche','home-contact'].forEach(x => $(x).classList.toggle('hidden', x !== id));
}
// Page Contact : même texte que la présentation de l'accueil (une seule source, #beta-card)
window.showContact = () => {
  showView('home');
  showHomeSection('home-contact');
  $('contact-card').innerHTML = $('beta-card').innerHTML;
  window.scrollTo(0, 0);
};
/* ---------- Invitations admin (super admin) ---------- */
window.showHomeInvit = async () => {
  if(!isSuperAdmin) return;
  showView('home');
  showHomeSection('home-invit');
  loadAdminInvites(); loadAdmins();
};
window.createAdminInvite = async () => {
  const max = parseInt($('inv-quota').value, 10);
  if(!(max >= 0)) return say('inv-msg', 'Nombre de ligues invalide.', false);
  const { error } = await sb.from('invitations').insert({ kind: 'organisateur', invited_by: currentUser.id, max_ligues: max });
  if(error) return say('inv-msg', 'Erreur : ' + error.message, false);
  say('inv-msg', 'Lien créé. Envoie-le à la personne.', true);
  loadAdminInvites();
};
async function loadAdminInvites(){
  const { data, error } = await sb.from('invitations').select('id,token,expires_at,revoked,used_at,max_ligues')
    .eq('kind', 'organisateur').order('expires_at', { ascending: false });
  if(error) return say('inv-msg', 'Erreur : ' + error.message, false);
  $('inv-list').innerHTML = data.length ? data.map(i => {
    const etat = i.used_at ? 'Utilisé' : i.revoked ? 'Désactivé' : new Date(i.expires_at) < new Date() ? 'Expiré' : 'Actif';
    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)">
      <span class="muted">${etat} · ${i.max_ligues} ligue(s) · expire ${new Date(i.expires_at).toLocaleDateString('fr-CA')}</span>
      <span class="row" style="margin:0">${etat === 'Actif' ? `<button class="small" onclick="copyAdminInvite('${i.token}')">Copier</button><button class="small btn-del" onclick="revokeAdminInvite('${i.id}')">Désactiver</button>` : ''}</span>
    </div>`;
  }).join('') : '<div class="muted">Aucun lien pour l’instant.</div>';
}
window.copyAdminInvite = async token => {
  const link = `${location.origin}${location.pathname}?invite=${token}`;
  try{ await navigator.clipboard.writeText(link); say('inv-msg', 'Lien copié.', true); }
  catch(e){ say('inv-msg', 'Copie impossible. Lien : ' + link, false); }
};
window.revokeAdminInvite = async id => {
  const { error } = await sb.from('invitations').update({ revoked: true }).eq('id', id);
  if(error) return say('inv-msg', 'Erreur : ' + error.message, false);
  loadAdminInvites();
};
async function loadAdmins(){
  const { data, error } = await sb.rpc('liste_admins');
  if(error) return say('admin-msg', 'Erreur : ' + error.message, false);
  $('admin-list').innerHTML = data.length ? data.map(a => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 0;border-top:1px solid var(--line)">
      <span><b>${esc(a.courriel)}</b> <span class="muted">· ${a.utilisees} ligue(s) créée(s)</span></span>
      <span class="row" style="margin:0;gap:6px"><input id="q-${a.id}" type="number" min="0" value="${a.max_ligues}" style="width:80px"><button class="small" onclick="saveQuota('${a.id}')">Enregistrer</button></span>
    </div>`).join('') : '<div class="muted">Aucun admin pour l’instant.</div>';
}
window.saveQuota = async id => {
  const v = parseInt($('q-' + id).value, 10);
  if(!(v >= 0)) return say('admin-msg', 'Quota invalide.', false);
  const { error } = await sb.rpc('set_admin_quota', { p_user: id, p_max: v });
  if(error) return say('admin-msg', 'Erreur : ' + error.message, false);
  say('admin-msg', 'Quota mis à jour.', true);
  loadAdmins();
};

// Formulaire de cotes réutilisé partout (même design que « Ajouter un joueur »)
const LEGEND_HTML = `<details class="legend">
  <summary>Légende des cotes</summary>
  <table>
    <tr><td>A</td><td>Niveau NHL, AHL ou équivalent</td></tr>
    <tr><td>B+</td><td>Niveau ECHL, LNAH, U Sports, NCAA ou équivalent</td></tr>
    <tr><td>B-</td><td>Niveau CHL (Junior majeur) ou équivalent</td></tr>
    <tr><td>C+</td><td>Niveau Junior AAA, Senior AAA, collégial ou équivalent</td></tr>
    <tr><td>C-</td><td>Niveau Junior AA, Senior Élite ou équivalent</td></tr>
    <tr><td>D+</td><td>Niveau compétitif AA-BB hockey mineur</td></tr>
    <tr><td>D-</td><td>Niveau hockey mineur A</td></tr>
    <tr><td>E+</td><td>Niveau hockey mineur B</td></tr>
    <tr><td>E-</td><td>Niveau hockey mineur C, ligue adulte compétitive ou intermédiaire</td></tr>
    <tr><td>F+</td><td>Ligue adulte récréative — expérience moyenne</td></tr>
    <tr><td>F</td><td>Ligue adulte récréative — expérience limitée</td></tr>
    <tr><td>F-</td><td>Débutant en ligue adulte</td></tr>
    <tr><td>G</td><td>Apprend à patiner ou à jouer au hockey</td></tr>
  </table>
</details>`;
function buildRatings(pre){
  $(pre+'-positions').innerHTML = LEGEND_HTML + POS.map(pos => `
    <div class="posrow">
      <label><input type="checkbox" id="${pre}-chk-${pos}" onchange="togglePosRow('${pre}','${pos}',this.checked)"> ${pos}</label>
      <div id="${pre}-box-${pos}" class="cote-box hidden"><select id="${pre}-r-${pos}">${COTES.map(([l])=>`<option value="${l}">${l}</option>`).join('')}</select></div>
    </div>`).join('');
  const chips = TRAITS.map(t => `<span class="chip" data-id="${t.id}" onclick="this.classList.toggle('on')">${esc(t.nom)}</span>`).join('');
  $(pre+'-forces').innerHTML = chips; $(pre+'-faiblesses').innerHTML = chips;
}
window.togglePosRow = (pre, pos, on) => {
  $(`${pre}-box-${pos}`).classList.toggle('hidden', !on);
  if(on) $(`${pre}-r-${pos}`).value = LIGUE_CIBLE;
};
function readRatings(pre){
  const ratings = {};
  POS.forEach(pos => { if($(`${pre}-chk-${pos}`).checked) ratings[pos] = $(`${pre}-r-${pos}`).value; });
  const ids = k => [...document.querySelectorAll(`#${pre}-${k} .chip.on`)].map(c => c.dataset.id);
  return { ratings, forces: ids('forces'), faiblesses: ids('faiblesses') };
}
function fillRatings(pre, ratings, forces, faiblesses){
  POS.forEach(pos => {
    const on = ratings[pos] !== undefined;
    $(`${pre}-chk-${pos}`).checked = on;
    $(`${pre}-box-${pos}`).classList.toggle('hidden', !on);
    $(`${pre}-r-${pos}`).value = on ? ratings[pos] : LIGUE_CIBLE;
  });
  document.querySelectorAll(`#${pre}-forces .chip`).forEach(c => c.classList.toggle('on', forces.includes(c.dataset.id)));
  document.querySelectorAll(`#${pre}-faiblesses .chip`).forEach(c => c.classList.toggle('on', faiblesses.includes(c.dataset.id)));
}
function buildJoinForm(){ buildRatings('jp'); }
window.requestJoin = async () => {
  const payload = { p_token: inviteToken, p_statut: $('j-statut').value };
  if(!$('j-fiche').classList.contains('hidden')){
    payload.p_name = $('j-name').value.trim();
    payload.p_sexe = $('j-sexe').value;
    if(!payload.p_name) return say('join-msg', 'Donne ton nom.', false);
  }
  if(!$('j-ratings').classList.contains('hidden')){
    const { ratings, forces, faiblesses } = readRatings('jp');
    if(!Object.keys(ratings).length) return say('join-msg', 'Coche au moins une position.', false);
    payload.p_ratings = ratings;
    payload.p_forces = forces;
    payload.p_faiblesses = faiblesses;
  }
  const { data: rid, error } = await sb.rpc('request_join', payload);
  if(error) return say('join-msg', 'Erreur : ' + error.message, false);
  const c = readContacts('jp');
  if(!$('j-contact').classList.contains('hidden') && Object.values(c).some(Boolean)){
    const { data: me } = await sb.from('players').select('id').eq('user_id', currentUser.id).maybeSingle();
    if(me){ const e2 = await saveContacts(me.id, 'jp'); if(e2) console.warn('Coordonnées non sauvegardées', e2); }
  }
  inviteToken = null; clearInviteUrl();
  // Admin déjà membre : ajouté directement comme joueur, pas d'attente d'approbation
  if(rid === null){ await loadProfile(); return showHome(); }
  showOnlyCard('wait-card');
};

/* ---------- Ma fiche (joueur, sans ligue requise) ---------- */
let myFiche = null;
function buildFicheForm(){ buildRatings('mf'); }
// Coordonnées : seul le joueur peut les écrire (table player_contacts)
function readContacts(pre){
  const v = k => $(pre + '-' + k).value.trim();
  return { telephone: v('tel') || null, courriel: v('mail') || null, urgence_nom: v('urg-nom') || null, urgence_tel: v('urg-tel') || null };
}
function fillContacts(pre, c){
  c = c || {};
  $(pre+'-tel').value = c.telephone || ''; $(pre+'-mail').value = c.courriel || '';
  $(pre+'-urg-nom').value = c.urgence_nom || ''; $(pre+'-urg-tel').value = c.urgence_tel || '';
}
async function saveContacts(playerId, pre){
  const { error } = await sb.from('player_contacts').upsert({ player_id: playerId, ...readContacts(pre), updated_at: new Date().toISOString() });
  return error;
}
window.showMyFiche = async () => {
  currentLeague = null; KEY = null;
  showView('home');
  showHomeSection('home-fiche');
  const { data, error } = await sb.from('players').select('id,name,sexe,ratings,forces,faiblesses').eq('user_id', currentUser.id).maybeSingle();
  if(error) return say('mf-msg', 'Erreur : ' + error.message, false);
  myFiche = data;
  $('mf-title').textContent = data ? 'Ma fiche' : 'Créer ma fiche';
  $('mf-name').value = data?.name || '';
  $('mf-sexe').value = data?.sexe || 'Homme';
  fillRatings('mf', data?.ratings || {}, data?.forces || [], data?.faiblesses || []);
  let ct = null;
  if(data){ const r = await sb.from('player_contacts').select('telephone,courriel,urgence_nom,urgence_tel').eq('player_id', data.id).maybeSingle(); ct = r.data; }
  fillContacts('mf', data ? ct : { courriel: currentUser.email }); // nouvelle fiche : courriel du compte par défaut
  $('mf-msg').textContent = '';
};
window.saveMyFiche = async () => {
  const name = $('mf-name').value.trim();
  if(!name) return say('mf-msg', 'Donne ton nom.', false);
  const { ratings, forces, faiblesses } = readRatings('mf');
  if(!Object.keys(ratings).length) return say('mf-msg', 'Coche au moins une position.', false);
  const payload = { name, sexe: $('mf-sexe').value, ratings, forces, faiblesses };
  let error;
  const pid = myFiche ? myFiche.id : newUuid();
  if(myFiche){ ({ error } = await sb.from('players').update(payload).eq('id', pid)); }
  else { ({ error } = await sb.from('players').insert({ id: pid, user_id: currentUser.id, ...payload })); }
  if(error) return say('mf-msg', 'Erreur : ' + error.message, false);
  myName = (payload.name || '').trim() || null; renderWho();
  error = await saveContacts(pid, 'mf');
  if(error) return say('mf-msg', 'Fiche enregistrée, mais coordonnées non sauvegardées : ' + error.message, false);
  await showMyFiche();
  say('mf-msg', 'Fiche enregistrée.', true);
};

/* ---------- Accueil : mes ligues ---------- */
async function showHome(){
  try{ history.replaceState(null, '', location.pathname + location.search); }catch(e){}
  loadQuota();
  loadAllLeagues();
  currentLeague = null; KEY = null; editingLeagueId = null;
  showView('home');
  showHomeSection('home-list');
  await loadMyLeagues();
}
function showCreate(){
  if(!canCreateLeague()) return say('home-msg', 'Tu as atteint ton nombre de ligues permises. Demande au super admin d’en augmenter le nombre.', false);
  editingLeagueId = null;
  $('c-title').textContent = 'Créer une ligue'; $('c-submit').textContent = 'Créer la ligue';
  showView('home'); showHomeSection('home-create');
  resetCreateForm();
}
function showRoadmap(){ showView('roadmap'); renderSugg(); }
function goBack(){ if(currentLeague) showView('league'); else showHome(); }
async function loadMyLeagues(){
  $('league-list').innerHTML = '<div class="card muted">Chargement…</div>';
  const { data, error } = await sb.from('league_members')
    .select('role, leagues(id,name,cible,calibre_min,calibre_max,description,logo,style_ligue)')
    .eq('user_id', currentUser.id);
  if(error){ $('league-list').innerHTML = `<div class="card warn">Erreur : ${esc(error.message)}</div>`; return; }
  leagueCache = data.filter(r => r.leagues).map(r => ({ ...r.leagues, min: r.leagues.calibre_min, max: r.leagues.calibre_max, role: r.role }));
  renderLigueList();
  const { data: pend, error: errPend } = await sb.rpc('my_pending_requests');
  if(errPend){ say('home-msg', 'Demandes en attente indisponibles : ' + errPend.message, false); return; }
  renderPendingRequests(pend || []);
}
function renderPendingRequests(list){
  $('pending-list').innerHTML = list.length ? `<div class="card">
    <h2 class="rm-title" style="margin:0 0 6px;font-size:17px">Demandes en attente</h2>
    ${list.map(r => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)">
      <span><b>${esc(r.league_name)}</b> <span class="muted">· ${esc(r.statut_demande)}</span></span>
      <span class="muted">En attente d’approbation</span></div>`).join('')}
  </div>` : '';
}
function renderLigueList(){
  const gere = leagueCache.filter(l => l.role === 'admin');
  const joue = leagueCache.filter(l => l.role !== 'admin');
  const badge = l => l.role === 'admin' ? 'Capitaine' : l.role === 'sous_admin' ? 'Assistant' : 'Joueur';
  const carte = l => `
    <div class="card">
      <div class="row" style="gap:12px;flex-wrap:nowrap">${l.logo ? `<img src="${l.logo}" alt="" style="width:48px;height:48px;border-radius:50%;object-fit:cover;flex:0 0 48px">` : ''}<div class="lg-name" style="font-size:19px">${esc(l.name)}</div></div>
      <div class="muted" style="margin:8px 0">Niveau cible <b style="color:var(--text)">${esc(l.cible)}</b> · Calibres <b style="color:var(--text)">${esc(l.min)} à ${esc(l.max)}</b> · ${badge(l)}</div>
      <div class="muted" style="font-size:14px;margin-bottom:14px">${esc(l.description || '')}</div>
      <div class="actions">
        <button class="btn" onclick="openLeague('${l.id}')">Ouvrir</button>
        ${l.role === 'admin' ? `<button class="small btn-edit" onclick="editLeague('${l.id}')">Modifier</button>` : ''}
        ${l.role === 'admin' ? `<button class="small btn-del ${delLeagueArm===l.id?'confirm':''}" onclick="deleteLeague('${l.id}')">${delLeagueArm===l.id ? 'Confirmer la suppression' : 'Supprimer'}</button>` : ''}
      </div>
    </div>`;
  const section = (titre, liste) => liste.length
    ? `<h3 class="rm-title" style="margin:16px 0 8px;font-size:17px">${titre}</h3>${liste.map(carte).join('')}` : '';
  const html = section('Ligues que je gère', gere) + section('Ligues où je joue', joue);
  $('league-list').innerHTML = html
    || '<div class="card muted">Aucune ligue pour l’instant. Crée ta première ligue, ou demande une invitation à un organisateur.</div>';
}
window.deleteLeague = async id => {
  if(delLeagueArm !== id){
    delLeagueArm = id; renderLigueList();
    setTimeout(() => { if(delLeagueArm===id){ delLeagueArm=null; renderLigueList(); } }, 4000);
    return;
  }
  delLeagueArm = null;
  const { error } = await sb.from('leagues').delete().eq('id', id);
  if(error) return say('home-msg', 'Erreur : ' + error.message, false);
  try{ localStorage.removeItem('flair-play-league-' + id); }catch(e){}
  await loadMyLeagues();
};

function buildCreateForm(){
  ['c-cible','c-min','c-max'].forEach(id => { $(id).innerHTML = COTES.map(([l]) => `<option value="${l}">${l}</option>`).join(''); });
  resetCreateForm();
}
function resetCreateForm(){
  $('c-name').value = ''; $('c-desc').value = '';
  $('c-cible').value = 'F'; $('c-min').value = 'E-'; $('c-max').value = 'G';
  $('c-msg').textContent = '';
  pendingLogo = null; $('c-logo').value = ''; $('c-logo-prev').style.display = 'none';
  document.querySelectorAll('input[name="c-style"]').forEach(r => r.checked = r.value === 'pickup');
}
window.editLeague = id => {
  const l = leagueCache.find(x => x.id === id);
  if(!l || l.role !== 'admin') return;
  editingLeagueId = id;
  editingFromLeague = !!currentLeague;
  showView('home'); showHomeSection('home-create');
  $('c-title').textContent = 'Modifier la ligue'; $('c-submit').textContent = 'Enregistrer';
  $('c-name').value = l.name; $('c-desc').value = l.description || '';
  document.querySelectorAll('input[name="c-style"]').forEach(r => r.checked = r.value === 'pickup');
  $('c-cible').value = l.cible; $('c-min').value = l.min; $('c-max').value = l.max;
  $('c-msg').textContent = '';
  pendingLogo = l.logo || null; $('c-logo').value = '';
  $('c-logo-prev').src = l.logo || ''; $('c-logo-prev').style.display = l.logo ? 'block' : 'none';
};
// Seul « pickup » est offert pour l'instant ; « plusieurs équipes » viendra plus tard
const styleChoisi = () => 'pickup';
window.createLeague = async () => {
  const name = $('c-name').value.trim();
  const cible = $('c-cible').value, min = $('c-min').value, max = $('c-max').value;
  const idx = l => COTES.findIndex(([x]) => x===l);
  if(!name){ $('c-msg').textContent = 'Donne un nom à la ligue.'; $('c-name').focus(); return; }
  if(idx(min) > idx(max)){ $('c-msg').textContent = 'Le calibre le plus fort doit être au-dessus du plus faible (ex. E- à G).'; return; }
  if(idx(cible) < idx(min) || idx(cible) > idx(max)){ $('c-msg').textContent = 'Le niveau cible doit être compris dans la plage des calibres.'; return; }
  if(editingLeagueId){
    const id = editingLeagueId;
    $('c-msg').textContent = 'Enregistrement…';
    const { error: errUp } = await sb.from('leagues')
      .update({ name, cible, calibre_min: min, calibre_max: max, description: $('c-desc').value.trim() || null, logo: pendingLogo, style_ligue: styleChoisi() })
      .eq('id', id);
    if(errUp){ $('c-msg').textContent = 'Erreur : ' + errUp.message; return; }
    editingLeagueId = null;
    await loadMyLeagues();
    if(editingFromLeague) openLeague(id); else showHome();
    return;
  }
  $('c-msg').textContent = 'Création en cours…';
  const { data, error } = await sb.from('leagues')
    .insert({ name, cible, calibre_min: min, calibre_max: max, description: $('c-desc').value.trim() || null, logo: pendingLogo, style_ligue: styleChoisi() })
    .select('id').single();
  if(error){ $('c-msg').textContent = 'Erreur : ' + error.message; return; }
  await loadMyLeagues();
  openLeague(data.id);
};

// saisonId (facultatif) : saison à afficher, p. ex. celle d'un lien d'invitation ; sinon la saison en cours
window.openLeague = async (id, saisonId) => {
  let l = leagueCache.find(x => x.id===id);
  if(!l){ await loadMyLeagues(); l = leagueCache.find(x => x.id===id); }
  // Super admin : ouverture d'une ligue d'un autre admin (mode soutien, les droits viennent de la base)
  if(!l && isSuperAdmin){
    const { data: row, error } = await sb.from('leagues').select('id,name,cible,calibre_min,calibre_max,description,logo,style_ligue').eq('id', id).maybeSingle();
    if(error || !row){ return say('home-msg', 'Impossible d’ouvrir cette ligue.', false); }
    l = { ...row, min: row.calibre_min, max: row.calibre_max, role: 'admin', support: true };
  }
  if(!l) return;
  currentLeague = l;
  $('support-banner').classList.toggle('hidden', !l.support);
  if(l.support) $('support-banner').textContent = `Mode super admin : tu consultes la ligue « ${l.name} ». Tes changements sont réels.`;
  KEY = 'flair-play-league-' + id;
  LIGUE_CIBLE = l.cible;
  S = freshState(); load();
  formSel = {forces:[], faiblesses:[]}; swapSel = null; pending = null; finishArmed = null; histEdit = null;
  $('lg-name').textContent = l.name;
  $('sn-league-name').textContent = l.name;
  $('lg-badge').textContent = l.cible;
  $('lg-range').textContent = l.min + ' à ' + l.max;
  $('lg-desc').textContent = l.description || '';
  $('lg-logo').innerHTML = l.logo ? `<img src="${l.logo}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%">` : DEFAULT_LOGO;
  document.querySelectorAll('.nav-acces').forEach(el => el.classList.toggle('hidden', !isStaff()));
  document.body.classList.toggle('est-staff', isStaff()); // téléphone : Gestion passe dans le menu ☰
  PA = paEtatVide(); paNouvelle(false); geSous = null; $('tab-paiements').append($('pa-zone'));
  $('pa-contenu').innerHTML = ''; $('pa-alerte').classList.add('hidden');
  document.querySelectorAll('.pa-badge').forEach(b => b.classList.add('hidden'));
  $('btn-edit-league').classList.toggle('hidden', !isAdmin());
  $('add-row').classList.toggle('hidden', !isStaff()); // la rangée entière, pour ne pas garder son espace
  // Tri par cote : réservé à ceux qui voient les cotes (sinon l'ordre révélerait le classement)
  document.querySelectorAll('#sort-mode option[value^="cote_"]').forEach(o => { o.hidden = o.disabled = !voitCotes(); });
  if(!voitCotes() && sortMode.startsWith('cote_')){ sortMode = 'nom'; $('sort-mode').value = 'nom'; }
  // Sauvegarde (exports, import) : réservée au super admin
  $('sauv-card').classList.toggle('hidden', !isSuperAdmin);
  clearInterval(badgeTimer); badgeTimer = setInterval(refreshLeague, 60000);
  updateAccessBadge();
  paAlertes();
  saisonsLigue = []; currentSaison = null; S.ligue = [];
  fermerAjoutSaison(); $('as-zone').classList.toggle('hidden', !isStaff());
  showView('league'); showTab('joueurs'); hautDePage();
  $('player-list').innerHTML = '<div class="card muted">Chargement…</div>';
  await chargerSaisons(saisonId);
  PA.saisonId = currentSaison ? currentSaison.id : null;
  await loadLeaguePlayers();
  await chargerEquipesSaison();
  await loadSeances();
  await loadSeancePresences();
  await loadCurrentMatch();
  await loadFinishedMatches();
  renderPlayers(); renderPresences(); renderTeams(); renderMatch();
};

/* ---------- Accès (admin de ligue) : liens et demandes ---------- */
window.createJoinLink = async () => {
  if(!isStaff() || !currentSaison) return;
  const { error } = await sb.from('invitations').insert({ kind: 'joueur', league_id: currentLeague.id, saison_id: currentSaison.id });
  if(error) return say('link-msg', 'Erreur : ' + error.message, false);
  say('link-msg', 'Lien créé.', true);
  loadLinks();
};
// Liens d'invitation de la saison affichée : un joueur qui l'utilise demande à rejoindre cette saison
async function loadLinks(){
  if(!isStaff()) return;
  $('link-titre').textContent = currentSaison ? `Lien d’invitation pour la saison « ${currentSaison.nom} »` : 'Lien d’invitation';
  $('link-terminee').classList.toggle('hidden', !saisonTerminee(currentSaison));
  if(!currentSaison){ $('link-list').innerHTML = '<div class="muted">Aucune saison : crée d’abord une saison (Réglages).</div>'; return; }
  const { data, error } = await sb.from('invitations').select('id,token,expires_at,revoked')
    .eq('league_id', currentLeague.id).eq('saison_id', currentSaison.id).eq('kind', 'joueur').order('created_at', { ascending: false });
  if(error) return say('link-msg', 'Erreur : ' + error.message, false);
  $('link-list').innerHTML = data.length ? data.map(i => {
    const active = !i.revoked && new Date(i.expires_at) > new Date();
    return `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)">
      <span class="muted">${active ? 'Actif' : 'Inactif'} · expire ${new Date(i.expires_at).toLocaleDateString('fr-CA')}</span>
      <span class="row" style="margin:0">${active ? `<button class="small" onclick="copyLink('${i.token}')">Copier</button><button class="small btn-del" onclick="revokeLink('${i.id}')">Désactiver</button>` : ''}</span>
    </div>`;
  }).join('') : '<div class="muted">Aucun lien pour l’instant.</div>';
}
window.copyLink = async token => {
  const link = `${location.origin}${location.pathname}?invite=${token}`;
  try{ await navigator.clipboard.writeText(link); say('link-msg', 'Lien copié.', true); }
  catch(e){ say('link-msg', 'Copie impossible. Lien : ' + link, false); }
};
window.revokeLink = async id => {
  const { error } = await sb.from('invitations').update({ revoked: true }).eq('id', id);
  if(error) return say('link-msg', 'Erreur : ' + error.message, false);
  loadLinks();
};
async function updateAccessBadge(){
  if(!isStaff() || !sb) return;
  const { count, error } = await sb.from('join_requests').select('id', { count: 'exact', head: true })
    .eq('league_id', currentLeague.id).eq('etat', 'en_attente');
  if(error) return;
  document.querySelectorAll('.acces-badge').forEach(b => { b.textContent = count; b.classList.toggle('hidden', !count); });
}
async function loadRequests(){
  if(!isStaff()) return;
  // Toutes les demandes de la ligue, chacune avec sa saison
  const { data, error } = await sb.from('join_requests').select('id,statut_demande,saison_id,players(name,sexe)')
    .eq('league_id', currentLeague.id).eq('etat', 'en_attente').order('created_at');
  if(error) return say('req-msg', 'Erreur : ' + error.message, false);
  updateAccessBadge();
  const saisonDe = id => (saisonsLigue.find(s => s.id === id) || {}).nom || '';
  $('req-list').innerHTML = data.length ? data.map(r => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid var(--line)">
      <span><b>${esc(r.players?.name || '?')}</b> <span class="muted">${esc(r.players?.sexe || '')} · ${esc(r.statut_demande)}${saisonDe(r.saison_id) ? ' · saison « ' + esc(saisonDe(r.saison_id)) + ' »' : ''}</span></span>
      <span class="row" style="margin:0"><button class="small" onclick="decide('${r.id}','approve_request')">Approuver</button><button class="small btn-del" onclick="decide('${r.id}','refuse_request')">Refuser</button></span>
    </div>`).join('') : '<div class="muted">Aucune demande en attente.</div>';
}
window.decide = async (id, fn) => {
  const { error } = await sb.rpc(fn, { p_request: id });
  if(error) return say('req-msg', 'Erreur : ' + error.message, false);
  say('req-msg', fn === 'approve_request' ? 'Demande approuvée.' : 'Demande refusée.', true);
  if(fn === 'approve_request') await loadLeaguePlayers();
  loadRequests();
};

/* ---------- Paiements : saisons, échéances, suivi (v21) ---------- */
// Capitaine (et super admin) : vues Suivi et Réglages. Les autres membres : leurs propres paiements.
// Les montants dus sont calculés dans la base (dus_saison) ; ici, seulement l'aperçu des Réglages.
let PA = null;
function paEtatVide(){
  return { vue: 'suivi', onglet: 'reg', saisons: [], saisonId: null, mes: [], suivi: [], echeances: [], echBrouillon: [], parts: [], ouvert: null, rappel: null, pjOuvert: null, filtreRetard: false, refReglages: '', horsSaison: [], toutOuvert: false };
}
const argent = n => Number(n || 0).toLocaleString('fr-CA', { style: 'currency', currency: 'CAD' });
const fmtJour = d => {
  if(!d) return '—';
  const [y, m, j] = String(d).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, j).toLocaleDateString('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });
};
function aujourdhui(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function joursAvant(date, auj = aujourdhui()){
  const a = new Date(auj + 'T00:00:00'), b = new Date(String(date).slice(0, 10) + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}
const resteDu = r => Math.max(0, Number(r.du) - Number(r.recu || 0));
// Statut d'un montant dû : paye, retard, partiel, bientot (dans les 14 jours), avenir,
// ou rembourser (reçu alors que plus rien n'est dû, p. ex. échéance payée d'avance puis départ)
function statutPaiement(du, recu, date, auj = aujourdhui()){
  du = Number(du) || 0; recu = Number(recu) || 0;
  if(du <= 0 && recu > 0) return 'rembourser';
  if(du <= 0 || recu >= du - 0.005) return 'paye';
  const j = joursAvant(date, auj);
  if(j < 0) return 'retard';
  if(recu > 0) return 'partiel';
  return j <= 14 ? 'bientot' : 'avenir';
}
const STATUTS = { paye: 'Payé ✓', retard: 'En retard', partiel: 'Partiel', bientot: 'À venir', avenir: 'À venir', rembourser: 'À rembourser' };
// Non payé, en retard ou dû dans les 14 jours : alerte et rappel
const enAlerte = (r, auj = aujourdhui()) => resteDu(r) > 0.005 && joursAvant(r.date_due, auj) <= 14;
// Aperçu des Réglages : même calcul que la base (dus_saison). Chaque échéance est partagée, au cent près
// (plus fort reste), entre les places présentes à sa date. Une place = un joueur et son remplaçant éventuel.
// parts : [{ id, part, arrivee, depart, mode ('repartir' | 'ligue'), remplace }]
// Renvoie le total de chaque joueur et la somme absorbée par la ligue (départs « ligue »).
// Calcul en nombres entiers (cents, parts en centièmes) : exactement le même que la base, sans erreur d'arrondi.
// Les cents de plus tournent : chaque échéance commence là où la précédente s'est arrêtée (v23).
// Places présentes à une date : qui paie (le joueur, son remplaçant ou la ligue) et sa part en centièmes
function poolEcheance(places, d){
  const pool = [];
  places.forEach(({ a, b }) => {
    let qui;
    if(a.arrivee && d < a.arrivee) qui = 'hors';
    else if(!a.depart || d < a.depart) qui = a.id;
    else if(b && d >= (b.arrivee || a.depart)) qui = (!b.depart || d < b.depart) ? b.id : b.mode === 'ligue' ? 'ligue' : 'hors';
    else qui = a.mode === 'ligue' ? 'ligue' : 'hors';
    if(qui !== 'hors') pool.push({ place: a.id, q: Math.round(Number(a.part) * 100), qui });
  });
  return pool;
}
const placesDe = parts => parts.filter(p => !p.remplace).map(a => ({ a, b: parts.find(p => p.remplace === a.id) }));
const cleEch = (e, auj) => (e.date || auj) + '|' + (e.id || '');
function dusApercu(echs, parts, auj = aujourdhui()){
  const res = new Map(parts.map(p => [p.id, 0]));
  let ligue = 0;
  const parEch = []; // détail de chaque échéance, dans l'ordre : { e, date, montant, par (id → $), ligue }
  const decal = new Map(); // par part (q) : cents de plus déjà donnés à ce groupe aux échéances précédentes
  const places = placesDe(parts);
  // Ordre des échéances (date, puis id), comme dans la base
  const rangs = [...echs].sort((x, y) => cleEch(x, auj) < cleEch(y, auj) ? -1 : cleEch(x, auj) > cleEch(y, auj) ? 1 : 0);
  rangs.forEach(e => {
    const d = e.date || auj, M = Math.round(Number(e.montant || 0) * 100);
    const pool = poolEcheance(places, d);
    const Q = pool.reduce((s, x) => s + x.q, 0);
    const det = { e, date: e.date || '', montant: M / 100, par: new Map(), ligue: 0 };
    parEch.push(det);
    if(!(Q > 0) || !(M > 0)) return;
    pool.forEach(x => { x.c = Math.floor(M * x.q / Q); x.r = M * x.q - x.c * Q; });
    let n = M - pool.reduce((s, x) => s + x.c, 0);
    // Les places de même part ont le même reste : leurs cents de plus tournent dans le groupe
    const groupes = new Map();
    [...pool].sort((x, y) => x.place < y.place ? -1 : 1).forEach(x => { if(!groupes.has(x.q)) groupes.set(x.q, []); groupes.get(x.q).push(x); });
    groupes.forEach((g, q) => { const off = decal.get(q) || 0; g.forEach((x, i) => { x.tour = (i + g.length - off % g.length) % g.length; }); });
    [...pool].sort((x, y) => (y.r - x.r) || (y.q - x.q) || (x.tour - y.tour)).forEach(x => { if(n > 0){ x.c++; n--; decal.set(x.q, (decal.get(x.q) || 0) + 1); } });
    pool.forEach(x => {
      if(x.qui === 'ligue'){ ligue += x.c; det.ligue += x.c / 100; }
      else { res.set(x.qui, res.get(x.qui) + x.c); det.par.set(x.qui, x.c / 100); }
    });
  });
  res.forEach((v, k) => res.set(k, v / 100));
  return { parJoueur: res, ligue: ligue / 100, parEch };
}
// Montant juste : une échéance se divise exactement entre les places présentes si elle est un multiple de « pas » cents.
// Au cent près : pas = Q / pgcd des parts ; en dollars ronds pour chacun : 100 fois plus.
const pgcd = (a, b) => { while(b){ [a, b] = [b, a % b]; } return a; };
function arrondiJuste(echs, parts, dollars, auj = aujourdhui()){
  const places = placesDe(parts);
  return echs.map(e => {
    const M = Math.round(Number(e.montant || 0) * 100);
    const pool = poolEcheance(places, e.date || auj);
    const Q = pool.reduce((s, x) => s + x.q, 0);
    if(!(Q > 0) || !(M > 0)) return M / 100;
    const g = pool.reduce((s, x) => pgcd(s, x.q), 0);
    const pas = (Q / g) * (dollars ? 100 : 1);
    return Math.ceil(M / pas) * pas / 100;
  });
}
function texteRappel(nom, items, ligue, url){
  const prenom = String(nom || '').trim().split(/\s+/)[0] || '';
  const auj = aujourdhui();
  const lignes = items.map(r => {
    const quoi = r.genre === 'remplacant' ? `pour le match ${r.seance_nom ? r.seance_nom + ' ' : ''}du ${fmtJour(r.date_due)}` : `dû le ${fmtJour(r.date_due)}`;
    return `- ${argent(resteDu(r))} ${quoi}${joursAvant(r.date_due, auj) < 0 ? ' (en retard)' : ''}`;
  });
  return `Bonjour ${prenom},\n\nPetit rappel de paiement pour ${ligue} :\n${lignes.join('\n')}\n\nDétails dans Flair Play : ${url}\n\nMerci !`;
}
const paSaison = () => PA && PA.saisons.find(s => s.id === PA.saisonId);
// Saison en cours (couvre aujourd'hui), sinon la prochaine qui commence, sinon la plus récente (comme saison_par_defaut, v23)
function saisonParDefaut(list){
  const auj = aujourdhui();
  const c = list.find(s => s.date_debut <= auj && auj <= s.date_fin);
  const prochaine = list.filter(s => s.date_debut > auj).sort((a, b) => a.date_debut < b.date_debut ? -1 : 1)[0];
  const recente = [...list].sort((a, b) => a.date_debut > b.date_debut ? -1 : 1)[0];
  return (c || prochaine || recente || {}).id || null;
}
const lienPaiements = () => location.href.split('?')[0].split('#')[0] + '#ligue=' + currentLeague.id + '&onglet=paiements';
const somme = (arr, f) => arr.reduce((a, x) => a + Number(f(x) || 0), 0);

async function paCharger(){
  if(!currentLeague || !sb) return;
  PA = PA || paEtatVide();
  if(isAdmin()){
    const { data, error } = await sb.from('saisons').select('id,nom,date_debut,date_fin,total,prix_remplacant,publiee,info_virement')
      .eq('league_id', currentLeague.id).order('date_debut', { ascending: false });
    if(error) return say('pa-msg', 'Erreur de chargement des paiements : ' + error.message, false);
    PA.saisons = data || [];
    PA.saisonId = currentSaison ? currentSaison.id : null; // la saison affichée (sélecteur de la carte de la ligue)
    await paChargerSaison();
  } else {
    const { data, error } = await sb.rpc('mes_paiements', { p_league: currentLeague.id });
    if(error) return say('pa-msg', 'Erreur de chargement des paiements : ' + error.message, false);
    PA.mes = data || [];
    const vues = new Map();
    PA.mes.forEach(r => { if(!vues.has(r.saison_id)) vues.set(r.saison_id, { id: r.saison_id, nom: r.saison_nom, date_debut: r.date_debut, date_fin: r.date_fin, publiee: true }); });
    PA.saisons = [...vues.values()];
    // Information pour virement : lisible par les membres dans une saison publiée (RLS)
    if(PA.saisons.length){
      const { data: inf } = await sb.from('saisons').select('id,info_virement').in('id', PA.saisons.map(x => x.id));
      (inf || []).forEach(x => { const v = PA.saisons.find(y => y.id === x.id); if(v) v.info_virement = x.info_virement; });
    }
    PA.saisonId = currentSaison ? currentSaison.id : null;
  }
  $('pa-msg').textContent = '';
  paRendre();
}
async function paChargerSaison(){
  PA.suivi = []; PA.echeances = []; PA.parts = []; PA.echBrouillon = [];
  if(!PA.saisonId) return;
  const [su, ec, pj] = await Promise.all([
    sb.rpc('suivi_paiements', { p_saison: PA.saisonId }),
    sb.from('echeances').select('id,date_echeance,montant').eq('saison_id', PA.saisonId).order('date_echeance'),
    paRequeteParts()
  ]);
  const err = su.error || ec.error || pj.error;
  if(err) say('pa-msg', 'Erreur : ' + err.message, false);
  PA.suivi = su.data || [];
  PA.echeances = ec.data || [];
  PA.echBrouillon = PA.echeances.map(e => ({ id: e.id, date: e.date_echeance, montant: Number(e.montant) }));
  PA.parts = paLireParts(pj.data);
  await paHorsSaison();
}
// Matchs de la saison, mais hors de ses dates, avec des remplaçants confirmés :
// personne ne les paie. Avis au capitaine (Suivi, onglet Remplaçants) pour qu'il ajuste les dates.
const ymdLocal = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
async function paHorsSaison(){
  PA.horsSaison = [];
  const s = paSaison(); if(!s || !Array.isArray(seances) || !seances.length) return;
  const jourDe = se => se.debut ? ymdLocal(new Date(se.debut)) : String(se.date_seance || '').slice(0, 10);
  const decale = (d, n) => { const x = new Date(d + 'T00:00:00'); x.setDate(x.getDate() + n); return ymdLocal(x); };
  const cand = seances.map(se => ({ se, jour: jourDe(se) })).filter(x => x.jour && (x.jour < s.date_debut || x.jour > s.date_fin));
  if(!cand.length) return;
  const ids = cand.map(x => x.se.id);
  const { data, error } = await sb.from('presences').select('seance_id,player_id,place').in('seance_id', ids).eq('place', 'confirme');
  if(error) return;
  PA.horsSaison = cand.map(x => ({ jour: x.jour, nom: x.se.nom,
    joueurs: (data || []).filter(r => r.seance_id === x.se.id && r.place === 'confirme')
      .map(r => pById(r.player_id)).filter(p => p && statutOf(p) === 'Remplaçant').map(p => p.name) }))
    .filter(x => x.joueurs.length).sort((a, b) => a.jour < b.jour ? -1 : 1);
}
const paRequeteParts = () => sb.from('saison_joueurs').select('player_id,part,date_arrivee,date_depart,depart_mode,remplace').eq('saison_id', PA.saisonId);
const paLireParts = rows => (rows || []).map(r => ({ id: r.player_id, part: Number(r.part), arrivee: r.date_arrivee, depart: r.date_depart, mode: r.depart_mode, remplace: r.remplace }));
// Arrivée, départ ou remplacement d'un joueur, en une ligne
function paInfoJoueur(p){
  if(!p) return '';
  const t = [];
  if(p.remplace) t.push(`Remplace ${nomJoueurPa(p.remplace)} depuis le ${fmtJour(p.arrivee)}`);
  else if(p.arrivee) t.push(`Depuis le ${fmtJour(p.arrivee)}`);
  if(p.depart){
    const b = PA.parts.find(x => x.remplace === p.id);
    t.push(`Départ le ${fmtJour(p.depart)} : ` + (b ? `part reprise par ${nomJoueurPa(b.id)}` : p.mode === 'ligue' ? 'perte absorbée par la ligue' : 'part répartie entre les autres'));
  }
  return t.join(' · ');
}
function nomJoueurPa(id){
  const p = pById(id) || (S.ligue || []).find(x => x.id === id); if(p) return p.name;
  const r = PA.suivi.find(x => x.player_id === id);
  return r ? r.name : '?';
}
function paRendre(){
  if(!PA) return;
  const admin = isAdmin();
  const reglages = admin && PA.vue === 'reglages', aucune = !PA.saisons.length;
  // La saison se choisit dans la carte de la ligue ; ici, seulement « Nouvelle saison » (Gestion › Réglages)
  $('pa-saison-box').classList.toggle('hidden', !reglages);
  $('pa-saison-vide').classList.toggle('hidden', !(reglages && aucune));
  if(reglages && aucune){ // aucune saison : formulaire ouvert d'office, sans « Annuler »
    paNouvelle(true);
  }
  $('pa-n-annuler').classList.toggle('hidden', aucune);
  if(!admin) return rendrePaiementsJoueur();
  if(PA.vue === 'reglages') rendreReglages(); else rendreSuivi();
}
// Suivi : onglet Paiements ; Réglages : Gestion > Réglages (capitaine). Les données sont relues à l'arrivée.
window.paVue = v => {
  if(!PA) return;
  if(v === 'reglages' && isAdmin()){ if(!$('tab-gestion').classList.contains('hidden')) return geOnglet('reglages'); geSous = 'reglages'; showTab('gestion'); }
  else showTab('paiements');
  hautDePage();
};
window.paFiltreRetard = () => { PA.filtreRetard = !PA.filtreRetard; PA.ouvert = null; PA.rappel = null; rendreSuivi(); };
window.paOnglet = o => { PA.onglet = o; PA.ouvert = null; PA.rappel = null; PA.toutOuvert = false; rendreSuivi(); };
function pastilleHTML(st){ return `<span class="pa-pastille ${st}">${STATUTS[st]}</span>`; }
// Une ligne : titre, détail (date, reçu), montant et pastille
function paLigneHTML(titre, r){
  const st = statutPaiement(r.du, r.recu, r.date_due);
  const j = joursAvant(r.date_due);
  const detail = st === 'rembourser' ? `Payé le ${fmtJour(r.recu_le)}, n’est plus dû : le capitaine te le remboursera`
    : st === 'paye' ? `Payé le ${fmtJour(r.recu_le)}`
    : Number(r.recu) > 0 ? `Payé ${argent(r.recu)} sur ${argent(r.du)} · reste ${argent(resteDu(r))}, dû le ${fmtJour(r.date_due)}`
    : st === 'retard' ? `Dû le ${fmtJour(r.date_due)}`
    : j === 0 ? 'Dû aujourd’hui' : st === 'bientot' ? `Dû dans ${j} jour${j > 1 ? 's' : ''}` : `Dû le ${fmtJour(r.date_due)}`;
  return `<div class="pa-ligne"><div class="pa-l-info"><b>${esc(titre)}</b><span class="muted">${esc(detail)}</span></div>
    <span class="pa-l-mt">${argent(st === 'rembourser' ? r.recu : r.du)}</span>${pastilleHTML(st)}</div>`;
}
function rendrePaiementsJoueur(){
  const rows = PA.mes.filter(r => r.saison_id === PA.saisonId);
  if(!rows.length){ $('pa-contenu').innerHTML = `<div class="card muted">Aucun paiement pour la saison${currentSaison ? ' « ' + esc(currentSaison.nom) + ' »' : ''}.</div>`; return; }
  const s = paSaison();
  // Payé : seulement ce qui couvre un montant dû ; le surplus (plus dû) est à rembourser
  const du = somme(rows, r => r.du), recu = somme(rows, r => Math.min(Number(r.recu || 0), Number(r.du)));
  const aRembourser = somme(rows, r => Math.max(0, Number(r.recu || 0) - Number(r.du)));
  const pct = du > 0 ? Math.min(100, Math.round(recu / du * 100)) : 100;
  const reg = rows.filter(r => r.genre === 'regulier'), rem = rows.filter(r => r.genre === 'remplacant');
  let h = `<div class="card"><h3>${esc(s ? s.nom : '')}</h3>
    <div class="pa-resume"><b>Payé ${argent(recu)}</b> sur ${argent(du)}</div>
    <div class="pres-bar"><span style="width:${pct}%"></span></div>
    <div class="muted">Reste à payer : ${argent(Math.max(0, du - recu))}</div>
    ${aRembourser > 0.005 ? `<div class="muted">À te rembourser par le capitaine : ${argent(aRembourser)}</div>` : ''}
    ${s && s.info_virement ? `<div class="pa-virement"><div class="muted">Envoie tes virements à</div>
      <div class="pa-virement-l"><b>${esc(s.info_virement)}</b><button class="mini" onclick="paCopierVirement()">Copier</button></div></div>` : ''}</div>`;
  if(reg.length) h += `<div class="card"><h3>Échéances</h3>${reg.map((r, i) => paLigneHTML(`Paiement ${i + 1}`, r)).join('')}</div>`;
  if(rem.length) h += `<div class="card"><h3>Matchs comme remplaçant</h3>${rem.map(r => paLigneHTML(`${r.seance_nom || 'Match'} · ${fmtJour(r.date_due)}`, r)).join('')}</div>`;
  $('pa-contenu').innerHTML = h;
}

window.paCopierVirement = async () => {
  const s = paSaison(); if(!s || !s.info_virement) return;
  try{ await navigator.clipboard.writeText(s.info_virement); say('pa-msg', 'Copié : ' + s.info_virement, true); }
  catch(e){ say('pa-msg', 'Copie impossible : sélectionne le texte à la main.', false); }
};

/* Capitaine : suivi */
function rendreSuivi(){
  const box = $('pa-contenu');
  const s = paSaison();
  if(!s){
    box.innerHTML = `<div class="card"><p class="muted" style="margin-top:0">Aucune saison pour l’instant.</p><button class="btn" style="width:100%" onclick="paVue('reglages')">Créer une saison</button></div>`;
    return;
  }
  const auj = aujourdhui();
  const rem = PA.onglet === 'rem';
  const liste = PA.suivi.filter(r => r.genre === (rem ? 'remplacant' : 'regulier'));
  let h = s.publiee ? '' : `<div class="card pa-note">Paiements en brouillon : les joueurs ne les voient pas encore. Publie-les dans Gestion › Réglages.</div>`;
  if(PA.flash){ h += `<div class="pa-flash" role="status">${esc(PA.flash)}</div>`; PA.flash = ''; }
  const nv = paRegHorsSaison();
  if(nv.length) h += `<div class="pa-nouveaux">${paAvisNouveaux(nv, '')}<button class="mini" onclick="paVue('reglages')">Réglages</button></div>`;
  h += `<div class="row pa-vues"><button class="seg${rem ? '' : ' on'}" onclick="paOnglet('reg')">Réguliers</button><button class="seg${rem ? ' on' : ''}" onclick="paOnglet('rem')">Remplaçants</button></div>`;
  const du = somme(liste, r => r.du), recu = somme(liste, r => r.recu);
  const alertes = liste.filter(r => enAlerte(r, auj));
  const nbRetard = alertes.filter(r => joursAvant(r.date_due, auj) < 0).length, nbBientot = alertes.length - nbRetard;
  if(PA.horsSaison.length){
    const un = PA.horsSaison.length === 1;
    const lignes = PA.horsSaison.map(x => `<li><b>${esc(x.nom || 'Match')}</b> <span class="muted">· ${fmtJour(x.jour)}</span><br>${x.joueurs.map(esc).join(', ')}</li>`).join('');
    h += `<div class="pa-nouveaux"><div class="pa-hors">
      <div>${un ? 'Ce match est' : `Ces ${PA.horsSaison.length} matchs sont`} hors des dates de la saison (du ${fmtJour(s.date_debut)} au ${fmtJour(s.date_fin)}). ${un ? 'Ses remplaçants confirmés ne paient' : 'Leurs remplaçants confirmés ne paient'} rien :</div>
      <ul>${lignes}</ul>
      <div>Pour les facturer, change les dates de la saison dans Gestion › Réglages.</div></div>
      <button class="mini" onclick="paVue('reglages')">Réglages</button></div>`;
  }
  if(rem){
    h += `<div class="card"><div class="muted">Surplus remplaçants</div><div class="pa-compteur">${argent(recu)} reçus</div>
      <div class="muted">À recevoir : ${argent(Math.max(0, du - recu))} · Prix par match : ${argent(s.prix_remplacant)}</div></div>`;
  } else {
    const pct = du > 0 ? Math.min(100, Math.round(recu / du * 100)) : 0;
    const parEch = PA.echeances.map(e => {
      const l = liste.filter(r => r.echeance_id === e.id);
      return `<div class="pa-tot"><span>${fmtJour(e.date_echeance)}</span><span>${argent(somme(l, r => r.recu))} / ${argent(somme(l, r => r.du))}</span></div>`;
    }).join('');
    h += `<div class="card"><div class="pa-resume"><b>Reçu ${argent(recu)}</b> sur ${argent(du)}</div>
      <div class="pres-bar"><span style="width:${pct}%"></span></div>${parEch}</div>`;
  }
  // Montants dus jusqu'à aujourd'hui et pas encore reçus en entier (p. ex. saison créée après coup)
  const passes = paMontantsPasses(liste, auj);
  if(passes.length){
    const quoi = rem ? 'les matchs passés comme payés' : 'les échéances passées comme payées';
    h += PA.toutOuvert ? `<div class="pa-edit pa-tout"><b>Marquer ${quoi}</b>
      <p class="muted">${passes.length} montant${passes.length > 1 ? 's' : ''} ${passes.length > 1 ? 'dus' : 'dû'} jusqu’à aujourd’hui, pour ${argent(somme(passes, resteDu))} au total, ${passes.length > 1 ? 'seront inscrits' : 'sera inscrit'} comme reçu${passes.length > 1 ? 's' : ''} en entier. Utile pour une saison créée après coup, quand ces montants ont déjà été payés.</p>
      <label for="pa-tout-date">Reçu le</label><input id="pa-tout-date" type="date" value="${auj}">
      <div class="actions"><button class="btn btn-vert" onclick="paToutConfirmer()">Marquer comme payés</button><button class="small ghost" onclick="paToutOuvrir(false)">Annuler</button></div>
      <div id="pa-tout-msg" class="msg"></div></div>`
      : `<div class="pa-filtre"><button class="mini" onclick="paToutOuvrir(true)">Marquer ${quoi} (${passes.length})</button></div>`;
  }
  if(alertes.length){
    const t = [nbRetard ? `${nbRetard} en retard` : '', nbBientot ? `${nbBientot} d${nbBientot > 1 ? 'us' : 'û'} d’ici 2 semaines` : ''].filter(Boolean).join(', ');
    h += `<div class="pa-alerte-ligne${nbRetard ? ' grave' : ''}">${t}</div>`;
  }
  if(!liste.length){
    h += `<div class="card muted">${rem ? (Number(s.prix_remplacant) > 0 ? `Aucun remplaçant confirmé à un match de cette saison (du ${fmtJour(s.date_debut)} au ${fmtJour(s.date_fin)}).` : 'Le prix par match des remplaçants n’est pas encore fixé (Gestion › Réglages).') : 'Aucun joueur ou aucune échéance dans cette saison (Gestion › Réglages).'}</div>`;
    box.innerHTML = h; return;
  }
  // Ordre : joueurs en retard, puis dus d'ici 2 semaines, puis les autres (alphabétique dans chaque groupe)
  const groupes = new Map();
  liste.forEach(r => { if(!groupes.has(r.player_id)) groupes.set(r.player_id, []); groupes.get(r.player_id).push(r); });
  const rang = items => items.some(r => enAlerte(r, auj) && joursAvant(r.date_due, auj) < 0) ? 0 : items.some(r => enAlerte(r, auj)) ? 1 : 2;
  let ordre = [...groupes.entries()].map(([pid, items]) => ({ pid, items, rang: rang(items) }))
    .sort((a, b) => (a.rang - b.rang) || String(a.items[0].name).localeCompare(String(b.items[0].name), 'fr'));
  const nbJoueursRetard = ordre.filter(g => g.rang === 0).length;
  h += `<div class="pa-filtre"><button class="mini${PA.filtreRetard ? ' on' : ''}" onclick="paFiltreRetard()" aria-pressed="${!!PA.filtreRetard}">En retard seulement${nbJoueursRetard ? ` (${nbJoueursRetard})` : ''}</button></div>`;
  if(PA.filtreRetard){
    ordre = ordre.filter(g => g.rang === 0);
    if(!ordre.length) h += `<div class="card muted">Aucun paiement en retard.</div>`;
  }
  // Aide : comment confirmer un paiement reçu
  if(ordre.length) h += `<div class="pa-aide-suivi" role="note"><b>Paiement reçu ?</b> Touche ${rem ? 'le match' : 'l’échéance'} du joueur, vérifie le montant et la date, puis «&nbsp;Confirmer la réception&nbsp;».
    <br><span class="muted">Paiement partiel : entre le montant reçu. Pour corriger, touche de nouveau ${rem ? 'le match' : 'l’échéance'}, puis «&nbsp;Enregistrer&nbsp;» ou «&nbsp;Annuler le paiement&nbsp;».</span></div>`;
  ordre.forEach(({ pid, items }) => {
    const dJ = somme(items, r => r.du), rJ = somme(items, r => r.recu);
    const aRappeler = items.filter(r => enAlerte(r, auj));
    const info = rem ? '' : paInfoJoueur(PA.parts.find(x => x.id === pid));
    h += `<div class="card pa-joueur"><div class="pa-j-h"><span class="pa-j-nom">${esc(items[0].name)}</span>
      <span class="muted">${argent(rJ)} / ${argent(dJ)}</span>
      ${aRappeler.length ? `<button class="mini" onclick="paRappel('${pid}')">Rappel</button>` : ''}</div>
      ${info ? `<div class="muted pa-j-info">${esc(info)}</div>` : ''}
      <div class="pa-chips">${items.map(r => {
        const cle = r.echeance_id || r.seance_id;
        const st = statutPaiement(r.du, r.recu, r.date_due, auj);
        const titre = rem ? `${r.seance_nom ? esc(r.seance_nom) + ' · ' : ''}${fmtJour(r.date_due)}` : fmtJour(r.date_due);
        const sel = PA.ouvert && PA.ouvert.pid === pid && PA.ouvert.cle === cle;
        const etat = Number(r.recu) > 0 && st !== 'paye' && st !== 'rembourser' ? 'Reçu ' + argent(r.recu) : STATUTS[st];
        return `<button class="pa-chip ${st}${sel ? ' sel' : ''}" onclick="paOuvrir('${pid}','${cle}')"><span>${titre}</span><span><b>${argent(st === 'rembourser' ? r.recu : r.du)}</b> · <span class="pa-chip-st">${etat}</span></span></button>`;
      }).join('')}</div>
      ${PA.ouvert && PA.ouvert.pid === pid ? paEditeurHTML(items.find(r => (r.echeance_id || r.seance_id) === PA.ouvert.cle)) : ''}
      ${PA.rappel === pid ? paRappelHTML(pid, aRappeler) : ''}</div>`;
  });
  box.innerHTML = h;
}
function paEditeurHTML(r){
  if(!r) return '';
  const titre = r.genre === 'remplacant' ? `Match ${r.seance_nom ? r.seance_nom + ' ' : ''}du ${fmtJour(r.date_due)}` : `Échéance du ${fmtJour(r.date_due)}`;
  return `<div class="pa-edit"><div class="muted">${esc(titre)} · dû ${argent(r.du)}</div>
    ${Number(r.du) <= 0 && r.paiement_id ? '<p class="pa-note-remb">Ce montant n’est plus dû (départ du joueur ou changement de la saison). Rembourse-le, puis annule le paiement.</p>' : ''}
    <div class="grid2"><div><label for="pa-e-mt">Montant reçu ($)</label><input id="pa-e-mt" type="number" inputmode="decimal" min="0.01" step="0.01" value="${Number(r.recu || r.du).toFixed(2)}"></div>
    <div><label for="pa-e-date">Reçu le</label><input id="pa-e-date" type="date" value="${r.recu_le || aujourdhui()}"></div></div>
    <div class="actions pa-e-btns"><button class="btn btn-vert" onclick="paConfirmer()">${r.paiement_id ? 'Enregistrer' : 'Confirmer la réception'}</button>
    ${r.paiement_id ? `<button class="btn btn-del" onclick="paAnnuler('${r.paiement_id}')">Annuler le paiement</button>` : ''}
    <button class="btn ghost" onclick="paFermer()">Fermer</button></div>
    <div id="pa-e-msg" class="msg"></div></div>`;
}
function paRappelHTML(pid, items){
  const nom = nomJoueurPa(pid);
  const texte = texteRappel(nom, items, currentLeague.name, lienPaiements());
  const p = pById(pid);
  const courriel = p && p.contacts && p.contacts.courriel;
  const mailto = courriel ? `mailto:${courriel}?subject=${encodeURIComponent('Rappel de paiement : ' + currentLeague.name)}&body=${encodeURIComponent(texte)}` : '';
  return `<div class="pa-edit pa-rappel"><div class="muted">Rappel pour ${esc(nom)}</div>
    <textarea id="pa-r-texte" readonly rows="7">${esc(texte)}</textarea>
    <div class="actions">${courriel ? `<a class="btn pa-lien" href="${esc(mailto)}">Ouvrir le courriel</a>` : ''}
    <button class="small${courriel ? ' ghost' : ' btn'}" onclick="paCopierRappel()">Copier le message</button>
    <button class="small ghost" onclick="paRappel(null)">Fermer</button></div>
    ${courriel ? '' : '<div class="muted" style="margin-top:6px">Pas de courriel dans sa fiche : copie le message pour Messenger ou un texto.</div>'}
    <div id="pa-r-msg" class="msg"></div></div>`;
}
window.paOuvrir = (pid, cle) => {
  PA.ouvert = (PA.ouvert && PA.ouvert.pid === pid && PA.ouvert.cle === cle) ? null : { pid, cle };
  PA.rappel = null; rendreSuivi();
};
window.paFermer = () => { PA.ouvert = null; rendreSuivi(); };
window.paRappel = pid => { PA.rappel = PA.rappel === pid ? null : pid; PA.ouvert = null; rendreSuivi(); };
window.paCopierRappel = async () => {
  const t = $('pa-r-texte');
  try{ await navigator.clipboard.writeText(t.value); say('pa-r-msg', 'Message copié.', true); }
  catch(e){ t.select(); say('pa-r-msg', 'Copie automatique impossible : le texte est sélectionné, copie-le à la main.', false); }
};
// Montants de l'onglet affiché, dus jusqu'à aujourd'hui et pas encore reçus en entier
function paMontantsPasses(liste, auj = aujourdhui()){ return liste.filter(r => resteDu(r) > 0.005 && String(r.date_due) <= auj); }
window.paToutOuvrir = o => { PA.toutOuvert = o; PA.ouvert = null; PA.rappel = null; rendreSuivi(); };
// Double confirmation : le panneau (résumé), puis une dernière question
window.paToutConfirmer = async () => {
  if(!isAdmin()) return;
  const rem = PA.onglet === 'rem';
  const passes = paMontantsPasses(PA.suivi.filter(r => r.genre === (rem ? 'remplacant' : 'regulier')));
  const date = $('pa-tout-date').value;
  if(!date) return say('pa-tout-msg', 'Entre la date de réception.', false);
  if(!passes.length) return paToutOuvrir(false);
  if(!confirm(`Dernière vérification : marquer ${passes.length} montant${passes.length > 1 ? 's' : ''} (${argent(somme(passes, resteDu))}) comme reçu${passes.length > 1 ? 's' : ''} le ${fmtJour(date)} ?\n\nPour revenir en arrière, il faudra annuler chaque paiement un par un.`)) return;
  const nouveaux = passes.filter(r => !r.paiement_id).map(r => ({ saison_id: PA.saisonId, player_id: r.player_id,
    echeance_id: r.echeance_id || null, seance_id: r.seance_id || null, montant_recu: Number(r.du), recu_le: date }));
  if(nouveaux.length){
    const { error } = await sb.from('paiements').insert(nouveaux);
    if(error) return say('pa-tout-msg', 'Erreur : ' + error.message, false);
  }
  // Paiements partiels : complétés au montant dû
  for(const r of passes.filter(r => r.paiement_id)){
    const { error } = await sb.from('paiements').update({ montant_recu: Number(r.du), recu_le: date }).eq('id', r.paiement_id);
    if(error) return say('pa-tout-msg', 'Erreur : ' + error.message, false);
  }
  PA.toutOuvert = false;
  await paRecharger();
  PA.flash = `${passes.length} montant${passes.length > 1 ? 's' : ''} marqué${passes.length > 1 ? 's' : ''} comme payé${passes.length > 1 ? 's' : ''}.`;
  rendreSuivi();
};
async function paRecharger(){ await paChargerSaison(); rendreSuivi(); paAlertes(); }
window.paConfirmer = async () => {
  if(!isAdmin() || !PA.ouvert) return;
  const r = PA.suivi.find(x => x.player_id === PA.ouvert.pid && (x.echeance_id || x.seance_id) === PA.ouvert.cle);
  if(!r) return;
  const mt = Math.round(Number($('pa-e-mt').value) * 100) / 100, date = $('pa-e-date').value;
  if(!(mt > 0)) return say('pa-e-msg', 'Entre le montant reçu.', false);
  if(!date) return say('pa-e-msg', 'Entre la date de réception.', false);
  const { error } = r.paiement_id
    ? await sb.from('paiements').update({ montant_recu: mt, recu_le: date }).eq('id', r.paiement_id)
    : await sb.from('paiements').insert({ saison_id: PA.saisonId, player_id: r.player_id, echeance_id: r.echeance_id || null, seance_id: r.seance_id || null, montant_recu: mt, recu_le: date });
  if(error) return say('pa-e-msg', 'Erreur : ' + error.message, false);
  PA.ouvert = null;
  await paRecharger();
};
window.paAnnuler = async id => {
  if(!confirm('Annuler ce paiement ? Il redeviendra « à payer ».')) return;
  const { error } = await sb.from('paiements').delete().eq('id', id);
  if(error) return say('pa-e-msg', 'Erreur : ' + error.message, false);
  PA.ouvert = null;
  await paRecharger();
};

/* Capitaine : réglages */
function rendreReglages(){
  const s = paSaison();
  if(!s){ $('pa-contenu').innerHTML = ''; return; }
  const totalFixe = Number(s.total) > 0;
  const h = `<div class="card"><h3>Réglages de la saison ${s.publiee ? '<span class="pill pa-pub">Paiements publiés</span>' : '<span class="pill">Paiements en brouillon</span>'}</h3>
    <label for="pa-s-nom">Nom</label><input id="pa-s-nom" value="${esc(s.nom)}" maxlength="60" oninput="paMarquer()">
    <div class="grid2"><div><label for="pa-s-debut">Début</label><input id="pa-s-debut" type="date" value="${s.date_debut}" oninput="paMarquer()"></div>
    <div><label for="pa-s-fin">Fin</label><input id="pa-s-fin" type="date" value="${s.date_fin}" oninput="paMarquer()"></div></div>
    <label for="pa-s-total">Total de la saison ($)</label>
    <div class="pa-total"><input id="pa-s-total" type="number" inputmode="decimal" min="0" step="0.01" value="${totalFixe ? Number(s.total).toFixed(2) : ''}"${totalFixe ? ' disabled' : ''} oninput="paMajCalculs()">
    ${totalFixe ? '<button class="small ghost" onclick="paChangerTotal(true)">Changer</button>' : ''}</div>
    <div id="pa-total-box" class="pa-edit hidden">
      <p class="muted" style="margin-top:0">Le montant de chaque joueur sera recalculé. Pour éviter une erreur, entre le nouveau total deux fois.</p>
      <label for="pa-t1">Nouveau total ($)</label><input id="pa-t1" type="number" inputmode="decimal" min="0" step="0.01">
      <label for="pa-t2">Retape le nouveau total</label><input id="pa-t2" type="number" inputmode="decimal" min="0" step="0.01">
      <div class="actions"><button class="btn" onclick="paValiderTotal()">Valider</button><button class="small ghost" onclick="paChangerTotal(false)">Annuler</button></div>
      <div id="pa-t-msg" class="msg"></div>
    </div>
    <label for="pa-s-prix">Prix par match pour un remplaçant ($)</label>
    <input id="pa-s-prix" type="number" inputmode="decimal" min="0" step="0.01" value="${Number(s.prix_remplacant) > 0 ? Number(s.prix_remplacant).toFixed(2) : ''}" oninput="paMarquer()">
    <div class="muted seance-aide">Facturé automatiquement à chaque remplaçant confirmé à un match de la saison.<br>Il apparaît dans Paiements, onglet Remplaçants.</div>
    <label for="pa-s-virement">Information pour virement</label>
    <input id="pa-s-virement" type="text" maxlength="200" placeholder="email@example.com ou téléphone" value="${esc(s.info_virement || '')}" data-ref="${esc(s.info_virement || '')}" oninput="paVirementChange()">
    <div id="pa-s-virement2-box" class="hidden">
      <label for="pa-s-virement2">Confirme l’information pour virement</label>
      <input id="pa-s-virement2" type="text" maxlength="200" placeholder="Retape le courriel ou le téléphone" autocomplete="off" oninput="paVirementChange()" onpaste="return false">
      <div id="pa-s-virement-ok" class="pa-somme"></div>
    </div>
    <div class="muted seance-aide">Où les joueurs envoient leurs virements. Ils la voient dans Paiements, sous le montant de la saison.</div>
    </div>
    <div class="card"><h3>Échéances</h3>
    <p class="muted" style="margin-top:0">Montant à recevoir de toute la ligue à chaque date. Chaque joueur en paie sa part.</p>
    <div id="pa-ech-liste"></div>
    <div class="pa-ech-btns"><button class="btn ghost" onclick="paAjouterEch()">+ Ajouter une échéance</button><button class="btn ghost" onclick="paRepartirEch()">Répartir également</button></div>
    <div id="pa-ech-somme" class="pa-somme"></div>
    <div id="pa-arrondi" class="pa-arrondi hidden" role="status"></div></div>
    <div class="card"><h3>Joueurs de la saison <span class="muted" id="pa-pj-nb">(${PA.parts.length})</span></h3>
    <p class="muted" style="margin-top:0">Part de 100 % = un joueur complet. Un gardien à 50 % paie la moitié ; le total de la saison reste le même et les autres parts s’ajustent.<br>Un joueur qui quitte ou arrive en cours de saison : touche ✎ pour inscrire la date. Les remplaçants n’y sont pas : ils paient chaque match où ils sont confirmés, au prix fixé plus haut.</p>
    <div id="pa-nouveaux"></div>
    <div id="pa-pj-liste"></div>
    <div id="pa-pj-ligue" class="pa-pj-ligue hidden"></div>
    <div class="pa-ajout"><select id="pa-ajout" aria-label="Joueur à ajouter"></select><button class="small" onclick="paAjouterJoueur()">Ajouter</button></div>
    <div id="pa-pj-msg" class="msg"></div></div>
    <div class="card"><h3>Aperçu des paiements</h3>
    <p class="muted" style="margin-top:0">Ce que chaque joueur paiera à chaque échéance, selon les réglages de cette page. L’aperçu suit chaque changement, avant même l’enregistrement.</p>
    <div id="pa-apercu"></div></div>
    <div id="pa-modifie" class="pa-modifie hidden" role="status">Modifications non enregistrées</div>
    <button class="btn" id="pa-btn-enr" style="width:100%;margin-bottom:4px" onclick="paEnregistrer()">Enregistrer la saison</button>
    <div class="muted pa-aide">Enregistre toute la page : réglages, échéances et joueurs. ${s.publiee
      ? 'La saison est publiée : les joueurs verront les changements dès l’enregistrement.'
      : 'Les paiements restent un brouillon : les joueurs ne les voient pas tant qu’ils ne sont pas publiés.'}</div>
    <div id="pa-s-msg" class="msg" style="margin-bottom:12px"></div>
    <div class="card"><h3>Publication</h3>
    <p class="muted" style="margin-top:0">${s.publiee
      ? 'Publiée : chaque joueur voit ses montants et reçoit une alerte 2 semaines avant chaque échéance. « Retirer la publication » cache de nouveau les paiements aux joueurs.'
      : 'Brouillon : les joueurs voient la saison, ses matchs et ses joueurs, mais pas les paiements. « Publier la saison » enregistre aussi toute la page, puis chaque joueur voit ses montants et reçoit une alerte 2 semaines avant chaque échéance. Possible quand la somme des échéances égale le total.'}</p>
    <div class="actions">${s.publiee
      ? '<button class="small ghost" onclick="paPublier(false)">Retirer la publication</button>'
      : '<button class="btn btn-vert" id="pa-btn-pub" onclick="paPublier(true)">Publier la saison</button><button class="small btn-del" onclick="paSupprimerBrouillon()">Supprimer la saison</button>'}</div>
    <div id="pa-p-msg" class="msg"></div></div>`;
  $('pa-contenu').innerHTML = h;
  paRendreEcheances(); paRendreParts();
  PA.refReglages = paEtatReglages(); // état enregistré : référence pour « Modifications non enregistrées »
  paMajCalculs();
}
// Brouillon des Réglages : tout ce que « Enregistrer la saison » envoie, pour savoir s'il a changé
function paEtatReglages(){
  if(!$('pa-s-nom')) return '';
  return JSON.stringify({ n: $('pa-s-nom').value.trim(), d: $('pa-s-debut').value, f: $('pa-s-fin').value, t: paTotalSaisi(),
    p: Math.round(Number($('pa-s-prix').value || 0) * 100), v: $('pa-s-virement').value.trim(),
    e: PA.echBrouillon.map(e => [e.id || '', e.date || '', Math.round(Number(e.montant || 0) * 100)]),
    j: [...PA.parts].sort((a, b) => a.id < b.id ? -1 : 1).map(p => [p.id, p.part, p.arrivee || '', p.depart || '', p.depart ? p.mode : '', p.remplace || '']) });
}
function paModifie(){ return !!(PA && PA.vue === 'reglages' && PA.refReglages && $('pa-s-nom') && paEtatReglages() !== PA.refReglages); }
function paQuitterOk(){ return !paModifie() || confirm('Des modifications de la saison ne sont pas enregistrées. Les abandonner ?'); }
// Information pour virement : à retaper quand elle change, pour éviter une erreur de frappe
function paVirementErreur(){
  const v1 = $('pa-s-virement'), v2 = $('pa-s-virement2');
  if(!v1 || !v2) return '';
  const a = v1.value.trim();
  if(a === (v1.dataset.ref || '').trim() || a === '') return '';
  if(v2.value.trim() !== a) return 'Les deux informations pour virement ne sont pas identiques.';
  return '';
}
window.paVirementChange = () => {
  const v1 = $('pa-s-virement'), a = v1.value.trim();
  const change = a !== '' && a !== (v1.dataset.ref || '').trim();
  $('pa-s-virement2-box').classList.toggle('hidden', !change);
  if(!change) $('pa-s-virement2').value = '';
  const ok = $('pa-s-virement-ok'), b = $('pa-s-virement2').value.trim();
  ok.className = 'pa-somme' + (b ? (b === a ? ' ok' : ' bad') : '');
  ok.textContent = !b ? '' : b === a ? 'Les deux sont identiques ✓' : 'Pas identique au premier champ';
  paMarquer();
};
window.paMarquer = () => {
  const m = paModifie();
  if($('pa-modifie')) $('pa-modifie').classList.toggle('hidden', !m);
  if($('pa-btn-enr')) $('pa-btn-enr').classList.toggle('attente', m);
};
addEventListener('beforeunload', e => { if(paModifie()){ e.preventDefault(); e.returnValue = ''; } });
function paRendreEcheances(){
  $('pa-ech-liste').innerHTML = PA.echBrouillon.length ? PA.echBrouillon.map((e, i) => `<div class="pa-ech">
      <input type="date" value="${e.date || ''}" aria-label="Date de l’échéance ${i + 1}" oninput="paEch(${i},'date',this.value)">
      <input type="number" inputmode="decimal" min="0.01" step="0.01" placeholder="Montant" value="${e.montant ? Number(e.montant).toFixed(2) : ''}" aria-label="Montant de l’échéance ${i + 1}" oninput="paEch(${i},'montant',this.value)">
      <button class="mini rouge" onclick="paRetirerEch(${i})" aria-label="Retirer l’échéance ${i + 1}">×</button></div>`).join('')
    : '<div class="muted" style="margin-bottom:8px">Aucune échéance.</div>';
}
// Réguliers de la saison sans part dans ses paiements (p. ex. retirés des paiements) : avis au capitaine.
// Rien pour une saison terminée.
function paRegHorsSaison(){
  const s = paSaison(); if(!s || s.date_fin < aujourdhui()) return [];
  const dedans = new Set(PA.parts.map(p => p.id));
  return S.players.filter(p => statutOf(p) === 'Régulier' && !dedans.has(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
function paAvisNouveaux(nv, suite){
  const un = nv.length === 1;
  return `<span>${un ? 'Un régulier de la saison n’a pas de part dans ses paiements' : nv.length + ' réguliers de la saison n’ont pas de part dans ses paiements'} : <b>${nv.map(p => esc(p.name)).join(', ')}</b>. ${un ? 'Il ne paie' : 'Ils ne paient'} rien tant qu’${un ? 'il n’est pas ajouté' : 'ils ne sont pas ajoutés'}. ${suite}</span>`;
}
// Réguliers de la saison sans part dans les paiements (pour Ajouter et pour un remplacement)
// Seulement les réguliers : un remplaçant ne fait pas partie de la saison, il paie chaque match où il est confirmé
function paJoueursHorsSaison(){
  const dedans = new Set(PA.parts.map(p => p.id));
  return S.players.filter(p => statutOf(p) === 'Régulier' && !dedans.has(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
const paOptionsJoueurs = (liste, vide) => `<option value="">${vide}</option>` + liste.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
// Ordre alphabétique, chaque remplaçant juste sous le joueur qu'il remplace
function paOrdreParts(){
  const tri = (a, b) => nomJoueurPa(a.id).localeCompare(nomJoueurPa(b.id), 'fr');
  const liste = [];
  PA.parts.filter(p => !p.remplace).sort(tri).forEach(a => {
    liste.push(a);
    const b = PA.parts.find(x => x.remplace === a.id); if(b) liste.push(b);
  });
  return liste;
}
function paRendreParts(){
  const liste = paOrdreParts();
  const choix = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
  $('pa-pj-liste').innerHTML = liste.length ? liste.map(p => {
    const nom = esc(nomJoueurPa(p.id));
    const opts = choix.includes(p.part) ? choix : [...choix, p.part].sort((a, b) => a - b);
    const info = paInfoJoueur(p), ouvert = PA.pjOuvert === p.id;
    const part = p.remplace
      ? `<span class="pa-pj-part muted" title="Part du joueur remplacé">${Math.round(((PA.parts.find(x => x.id === p.remplace) || p).part) * 100)} %</span>`
      : `<select aria-label="Part de ${nom}" onchange="paPart('${p.id}', this.value)">${opts.map(v => `<option value="${v}"${v === p.part ? ' selected' : ''}>${Math.round(v * 100)} %</option>`).join('')}</select>`;
    return `<div class="pa-pj${p.depart ? ' parti' : ''}${p.remplace ? ' remp' : ''}"><span class="pa-pj-nom">${nom}${info ? `<small class="muted pa-pj-info">${esc(info)}</small>` : ''}</span>
      ${part}
      <span class="pa-pj-mt" data-mt="${p.id}"></span>
      <button class="mini${ouvert ? ' on' : ''}" onclick="paModifierJoueur('${p.id}')" aria-expanded="${ouvert}" aria-label="Arrivée, départ ou retrait de ${nom}">✎</button></div>
      ${ouvert ? paJoueurEditHTML(p) : ''}`;
  }).join('') : '<div class="muted">Aucun joueur dans cette saison.</div>';
  const nv = paRegHorsSaison();
  $('pa-nouveaux').innerHTML = nv.length ? `<div class="pa-nouveaux">${paAvisNouveaux(nv, `Ajoute-${nv.length === 1 ? 'le' : 'les'} (paiements à partir d’aujourd’hui) ou, s’il remplace un joueur parti, touche ✎ sur le joueur parti.`)}
    <button class="mini" onclick="paAjouterNouveaux()">Ajouter</button></div>` : '';
  const autres = paJoueursHorsSaison();
  $('pa-ajout').innerHTML = autres.length ? paOptionsJoueurs(autres, 'Ajouter un régulier de la saison…') : '<option value="">Tous les réguliers de la saison y sont</option>';
  if($('pa-pj-nb')) $('pa-pj-nb').textContent = `(${PA.parts.length})`;
}
// Fiche d'un joueur dans la saison : arrivée, départ (et ce qui arrive à sa part), retrait
function paJoueurEditHTML(p){
  const b = PA.parts.find(x => x.remplace === p.id);
  const mode = b ? 'remplace' : (p.mode || 'repartir');
  const radio = (v, titre, aide) => `<label class="pa-radio"><input type="radio" name="pa-j-mode" value="${v}"${mode === v ? ' checked' : ''}${b ? ' disabled' : ''} onchange="paDepartChange()">
    <span><b>${titre}</b><span class="muted">${aide}</span></span></label>`;
  const libres = paJoueursHorsSaison();
  return `<div class="pa-edit pa-pj-edit">
    ${p.remplace ? `<p class="muted" style="margin-top:0">Remplace ${esc(nomJoueurPa(p.remplace))} : paie sa part à partir de la date d’arrivée.</p>` : ''}
    <div class="grid2 pa-dates"><div><label for="pa-j-arr">${p.remplace ? 'Reprend la part le' : 'Arrivée (facultatif)'}</label><input id="pa-j-arr" type="date" value="${p.arrivee || ''}"></div>
    <div><label for="pa-j-dep">Départ (facultatif)</label><input id="pa-j-dep" type="date" value="${p.depart || ''}" oninput="paDepartChange()"></div></div>
    <div class="muted seance-aide">Le joueur paie les échéances datées à partir de son arrivée et avant son départ. Laisse vide s’il est là toute la saison.</div>
    <fieldset id="pa-j-modes" class="pa-modes${p.depart ? '' : ' hidden'}"><legend>Après son départ, sa part est :</legend>
      ${radio('repartir', 'Répartie entre les autres joueurs', 'Ils paient un peu plus à chaque échéance qui suit.')}
      ${radio('ligue', 'Absorbée par la ligue', 'Les autres ne paient pas plus ; la ligue reçoit moins.')}
      ${p.remplace ? '' : radio('remplace', 'Reprise par un nouveau joueur', 'Il paie la part du joueur parti à partir de son arrivée.')}
    </fieldset>
    <div id="pa-j-remp" class="${mode === 'remplace' && p.depart ? '' : 'hidden'}">${b
      ? `<p class="muted">Part reprise par <b>${esc(nomJoueurPa(b.id))}</b> depuis le ${fmtJour(b.arrivee)}. Pour changer, touche ✎ sur sa ligne et retire-le de la saison.</p>`
      : `<label for="pa-j-qui">Nouveau joueur</label>
        <select id="pa-j-qui">${libres.length ? paOptionsJoueurs(libres, 'Choisis un régulier de la saison…') : '<option value="">Aucun régulier de la saison sans part</option>'}</select>
        <label for="pa-j-qui-date">Il reprend la part le</label><input id="pa-j-qui-date" type="date" value="${p.depart || ''}">
        <div class="muted seance-aide">Par défaut, le jour du départ. Le nouveau joueur doit d’abord être inscrit comme régulier dans la saison (onglet Joueurs).</div>`}</div>
    <div class="actions"><button class="btn" onclick="paAppliquerJoueur('${p.id}')">Appliquer</button>
      <button class="small ghost" onclick="paModifierJoueur(null)">Fermer</button></div>
    <div id="pa-j-msg" class="msg"></div>
    <div class="pa-retrait"><button class="small btn-del" onclick="paRetirerJoueur('${p.id}')">Retirer de la saison</button>
      <span class="muted">Comme s’il n’y avait jamais été. Seulement s’il n’a rien payé ; sinon, inscris son départ.</span></div>
  </div>`;
}
window.paModifierJoueur = id => { PA.pjOuvert = PA.pjOuvert === id ? null : id; paRendreParts(); paMajCalculs(); };
window.paDepartChange = () => {
  const dep = $('pa-j-dep').value;
  $('pa-j-modes').classList.toggle('hidden', !dep);
  const m = document.querySelector('input[name="pa-j-mode"]:checked');
  $('pa-j-remp').classList.toggle('hidden', !(dep && m && m.value === 'remplace'));
  const d = $('pa-j-qui-date'); if(d && dep && (!d.value || d.value < dep)) d.value = dep;
};
window.paAppliquerJoueur = id => {
  const p = PA.parts.find(x => x.id === id); if(!p || !isAdmin()) return;
  const nom = nomJoueurPa(id), refus = t => say('pa-j-msg', t, false);
  const arr = $('pa-j-arr').value || null, dep = $('pa-j-dep').value || null;
  const m = document.querySelector('input[name="pa-j-mode"]:checked');
  const mode = m ? m.value : 'repartir';
  const b = PA.parts.find(x => x.remplace === id);
  if(arr && dep && dep <= arr) return refus('Le départ doit être après l’arrivée.');
  if(p.remplace && !arr) return refus('Entre la date où il reprend la part.');
  if(b && !dep) return refus(`${nomJoueurPa(b.id)} a repris sa part : retire d’abord ${nomJoueurPa(b.id)} de la saison pour annuler ce départ.`);
  let qui = null, quiDate = null;
  if(dep && mode === 'remplace' && !b){
    qui = $('pa-j-qui').value; quiDate = $('pa-j-qui-date').value || dep;
    if(!qui) return refus('Choisis le nouveau joueur qui reprend la part.');
  }
  p.arrivee = arr; p.depart = dep;
  // « Reprise » : en attendant l'arrivée du nouveau joueur, la ligue absorbe la part
  if(!b) p.mode = dep && mode !== 'repartir' ? 'ligue' : 'repartir';
  if(qui) PA.parts.push({ id: qui, part: p.part, arrivee: quiDate, depart: null, mode: 'repartir', remplace: id });
  PA.pjOuvert = null;
  paRendreParts(); paMajCalculs();
  say('pa-pj-msg', (qui ? `${nomJoueurPa(qui)} reprend la part de ${nom} à partir du ${fmtJour(quiDate)}.`
    : dep ? `Départ de ${nom} le ${fmtJour(dep)}.` : `${nom} : dates modifiées.`) + ' Appuie sur « Enregistrer la saison » pour confirmer.', true);
};
function paTotalSaisi(){ return Math.round(Number($('pa-s-total').value || 0) * 100) / 100; }
window.paMajCalculs = () => {
  if(!$('pa-ech-somme')) return;
  const total = paTotalSaisi();
  const sEch = Math.round(somme(PA.echBrouillon, e => e.montant) * 100) / 100;
  const juste = total > 0 && Math.abs(sEch - total) < 0.005;
  const el = $('pa-ech-somme');
  el.className = 'pa-somme ' + (juste ? 'ok' : 'bad');
  el.innerHTML = `Réparti : <b>${argent(sEch)}</b> sur ${argent(total)}${juste ? ' ✓' : total > 0 ? ` · ${sEch < total ? 'il manque ' + argent(total - sEch) : 'trop de ' + argent(sEch - total)}` : ''}`;
  // Sans échéance, aperçu sur le total entier
  const echs = PA.echBrouillon.length ? PA.echBrouillon : (total > 0 ? [{ date: '', montant: total }] : []);
  const { parJoueur, ligue, parEch } = dusApercu(echs, PA.parts);
  document.querySelectorAll('[data-mt]').forEach(x => { x.textContent = argent(parJoueur.get(x.dataset.mt)); });
  const ecarts = PA.echBrouillon.length ? paEcarts(parJoueur) : [];
  paRendreApercu(PA.echBrouillon.length ? parEch : [], parJoueur, ligue, ecarts);
  const nc = $('pa-pj-ligue');
  if(nc){ nc.classList.toggle('hidden', !(ligue > 0)); nc.textContent = `Absorbé par la ligue (départs sans reprise) : ${argent(ligue)} que personne ne paie.`; }
  if($('pa-btn-pub')) $('pa-btn-pub').disabled = !juste;
  paRendreArrondi(juste, ecarts);
  paMarquer();
};
// Aperçu des paiements : un joueur par ligne, une échéance par colonne (même calcul que la base).
// « — » : le joueur ne paie pas cette échéance (pas encore arrivé, ou parti).
// Joueurs de même part, là toute la saison, dont les totaux diffèrent (cents qui ne se divisent pas) :
// [{ part, peu: [ids] (le plus petit groupe, nommé), mtPeu, mtAutres }]
function paEcarts(parJoueur){
  const groupes = new Map();
  PA.parts.filter(p => !p.remplace && !p.arrivee && !p.depart && !PA.parts.some(x => x.remplace === p.id)).forEach(p => {
    const q = Math.round(Number(p.part) * 100); if(!(q > 0)) return;
    if(!groupes.has(q)) groupes.set(q, []); groupes.get(q).push(p.id);
  });
  const res = [];
  groupes.forEach((ids, q) => {
    const mts = ids.map(id => Math.round((parJoueur.get(id) || 0) * 100));
    const haut = Math.max(...mts), bas = Math.min(...mts);
    if(haut === bas) return;
    const hauts = ids.filter((id, i) => mts[i] === haut), autres = ids.filter((id, i) => mts[i] !== haut);
    const nommerHauts = hauts.length <= autres.length;
    const peu = nommerHauts ? hauts : autres;
    const mtPeu = nommerHauts ? haut : bas, mtAutres = nommerHauts ? (autres.every(id => Math.round(parJoueur.get(id) * 100) === bas) ? bas : null) : haut;
    res.push({ part: q / 100, peu, mtPeu: mtPeu / 100, mtAutres: mtAutres === null ? null : mtAutres / 100 });
  });
  return res;
}
function paRendreApercu(parEch, parJoueur, ligue, ecarts = []){
  const marques = new Set(ecarts.flatMap(g => g.peu));
  const box = $('pa-apercu'); if(!box) return;
  const liste = paOrdreParts();
  if(!parEch.length || !liste.length){
    box.innerHTML = `<div class="muted">${!liste.length ? 'Aucun joueur dans cette saison.' : 'Ajoute au moins une échéance pour voir ce que chacun paiera à chaque versement.'}</div>`;
    return;
  }
  const cell = v => v === undefined ? '<td class="muted">—</td>' : `<td>${argent(v)}</td>`;
  const tete = parEch.map((d, i) => `<th scope="col">${d.date ? esc(fmtJour(d.date)) : `Échéance ${i + 1}`}<small>${argent(d.montant)}</small></th>`).join('');
  const lignes = liste.map(p => `<tr${p.remplace ? ' class="remp"' : ''}><th scope="row">${p.remplace ? '↳ ' : ''}${esc(nomJoueurPa(p.id))}${p.part !== 1 && !p.remplace ? ` <small class="muted">${Math.round(p.part * 100)} %</small>` : ''}</th>
    ${parEch.map(d => cell(d.par.get(p.id))).join('')}<td class="pa-ap-tot${marques.has(p.id) ? ' pa-ap-ecart' : ''}"${marques.has(p.id) ? ' title="Total différent des autres joueurs de même part"' : ''}>${argent(parJoueur.get(p.id))}</td></tr>`).join('');
  const ligneLigue = ligue > 0 ? `<tr class="pa-ap-ligue"><th scope="row">Absorbé par la ligue <small class="muted">personne ne paie</small></th>${parEch.map(d => d.ligue > 0 ? `<td>${argent(d.ligue)}</td>` : '<td class="muted">—</td>').join('')}<td class="pa-ap-tot">${argent(ligue)}</td></tr>` : '';
  const recu = parEch.map(d => Math.round(somme([...d.par.values()], v => v) * 100) / 100);
  const pied = `<tr><th scope="row">Reçu par la ligue</th>${recu.map(v => `<td>${argent(v)}</td>`).join('')}<td class="pa-ap-tot">${argent(somme(recu, v => v))}</td></tr>`;
  box.innerHTML = `<div class="pa-apercu-wrap" tabindex="0" role="region" aria-label="Aperçu des paiements par échéance">
    <table class="pa-apercu"><thead><tr><th scope="col">Joueur</th>${tete}<th scope="col">Total</th></tr></thead>
    <tbody>${lignes}${ligneLigue}</tbody><tfoot>${pied}</tfoot></table></div>
    ${parEch.length > 2 ? '<div class="muted pa-apercu-aide">Glisse le tableau de côté pour voir toutes les échéances.</div>' : ''}`;
}
// Échéances qui ne se divisent pas exactement : on propose un total un peu plus haut pour des montants justes
function paRendreArrondi(juste, ecarts = []){
  const box = $('pa-arrondi'); if(!box) return;
  const echs = PA.echBrouillon, cacher = () => { box.innerHTML = ''; box.classList.add('hidden'); };
  if(!juste || !echs.length || echs.some(e => !e.date || !(Number(e.montant) > 0))) return cacher();
  const total = Math.round(somme(echs, e => e.montant) * 100) / 100;
  const cent = arrondiJuste(echs, PA.parts, false), dol = arrondiJuste(echs, PA.parts, true);
  const tot = arr => Math.round(arr.reduce((s, v) => s + v, 0) * 100) / 100;
  if(tot(cent) === total) return cacher(); // déjà juste
  const bouton = (arr, dollars, titre) => `<button class="mini" onclick="paAppliquerArrondi(${dollars})">${titre} : ${argent(tot(arr))} <span class="muted">(+${argent(tot(arr) - total)})</span></button>`;
  const noms = ids => { const n = ids.map(id => esc(nomJoueurPa(id))); return n.length > 1 ? n.slice(0, -1).join(', ') + ' et ' + n[n.length - 1] : n[0]; };
  const pct = part => part === 1 ? '' : ` à ${Math.round(part * 100)} %`;
  const phrases = ecarts.map(g => `<b>${noms(g.peu)}</b> ${g.peu.length > 1 ? 'paient' : 'paie'} <b>${argent(g.mtPeu)}</b>${g.mtAutres !== null ? `, les autres joueurs${pct(g.part)} ${argent(g.mtAutres)}` : ''}.`);
  box.innerHTML = (ecarts.length
    ? `<div><b>Totaux pas tout à fait égaux.</b> Sur la saison, ${phrases.join(' ')} Les cents de chaque échéance ne se divisent pas exactement entre les joueurs. Pour que chacun paie exactement la même chose, augmente un peu le total :</div>`
    : `<div><b>Totaux égaux ✓</b>, mais certains versements varient de 1 ¢ d’une échéance à l’autre (à tour de rôle). Pour des versements tous identiques, tu peux augmenter un peu le total :</div>`)
    + `<div class="pa-arrondi-btns">${bouton(cent, false, 'Au cent près')}${tot(dol) !== tot(cent) ? bouton(dol, true, 'En dollars ronds') : ''}</div>`;
  box.classList.remove('hidden');
}
window.paAppliquerArrondi = dollars => {
  if(!isAdmin()) return;
  const nouv = arrondiJuste(PA.echBrouillon, PA.parts, dollars);
  const t = Math.round(nouv.reduce((s, v) => s + v, 0) * 100) / 100, avant = paTotalSaisi();
  if(!confirm(`Passer le total de la saison de ${argent(avant)} à ${argent(t)} ?\n\nChaque échéance est ajustée pour que chaque joueur paie exactement sa part${dollars ? ', en dollars ronds' : ''}.`)) return;
  PA.echBrouillon.forEach((e, i) => { e.montant = nouv[i]; });
  $('pa-s-total').value = t.toFixed(2);
  paRendreEcheances(); paMajCalculs();
  say('pa-s-msg', `Total ajusté à ${argent(t)} (+${argent(t - avant)}) : chaque joueur paie exactement sa part. Appuie sur « Enregistrer la saison » pour confirmer.`, true);
};
window.paEch = (i, champ, v) => { PA.echBrouillon[i][champ] = champ === 'montant' ? Number(v) : v; paMajCalculs(); };
window.paAjouterEch = () => { PA.echBrouillon.push({ date: '', montant: 0 }); paRendreEcheances(); paMajCalculs(); };
window.paRetirerEch = i => { PA.echBrouillon.splice(i, 1); paRendreEcheances(); paMajCalculs(); };
window.paRepartirEch = () => {
  const n = PA.echBrouillon.length, total = paTotalSaisi();
  if(!n || !(total > 0)) return say('pa-s-msg', 'Entre le total et au moins une échéance.', false);
  const T = Math.round(total * 100), base = Math.floor(T / n);
  PA.echBrouillon.forEach((e, i) => { e.montant = (base + (i === n - 1 ? T - base * n : 0)) / 100; });
  paRendreEcheances(); paMajCalculs();
};
window.paChangerTotal = ouvrir => {
  $('pa-total-box').classList.toggle('hidden', !ouvrir);
  if(ouvrir){ $('pa-t1').value = ''; $('pa-t2').value = ''; $('pa-t-msg').textContent = ''; $('pa-t1').focus(); }
};
window.paValiderTotal = () => {
  const a = $('pa-t1').value.trim(), b = $('pa-t2').value.trim();
  if(!(Number(a) > 0)) return say('pa-t-msg', 'Entre le nouveau total.', false);
  if(Math.round(Number(a) * 100) !== Math.round(Number(b) * 100)) return say('pa-t-msg', 'Les deux montants ne sont pas identiques.', false);
  $('pa-s-total').value = Number(a).toFixed(2);
  paChangerTotal(false);
  paMajCalculs();
  say('pa-s-msg', 'Nouveau total : ajuste les échéances au besoin, puis enregistre la saison.', true);
};
// Valide et enregistre les réglages ; renvoie true si c'est fait
async function paEnregistrerReglages(){
  const nom = $('pa-s-nom').value.trim(), debut = $('pa-s-debut').value, fin = $('pa-s-fin').value;
  const refus = t => { say('pa-s-msg', t, false); return false; };
  if(!nom) return refus('Entre le nom de la saison.');
  if(!debut || !fin || fin < debut) return refus('Vérifie les dates de début et de fin.');
  if(PA.echBrouillon.some(e => !e.date || !(Number(e.montant) > 0))) return refus('Chaque échéance doit avoir une date et un montant.');
  const errVir = paVirementErreur();
  if(errVir){ $('pa-s-virement2').focus(); return refus(errVir); }
  const prix = Math.round(Number($('pa-s-prix').value || 0) * 100) / 100;
  const { error } = await sb.rpc('enregistrer_saison', {
    p_saison: PA.saisonId, p_nom: nom, p_debut: debut, p_fin: fin, p_total: paTotalSaisi(), p_prix_remplacant: prix,
    p_info_virement: $('pa-s-virement').value.trim(),
    p_echeances: PA.echBrouillon.map(e => ({ id: e.id || null, date: e.date, montant: Math.round(Number(e.montant) * 100) / 100 })),
    p_joueurs: PA.parts.map(p => ({ player_id: p.id, part: p.part, arrivee: p.arrivee || null, depart: p.depart || null,
      mode: p.depart ? (p.mode || 'repartir') : 'repartir', remplace: p.remplace || null }))
  });
  if(error) return refus('Erreur : ' + error.message);
  return true;
}
window.paEnregistrer = async () => {
  if(!isAdmin() || !(await paEnregistrerReglages())) return;
  await paCharger();
  await paSyncSaisons();
  say('pa-s-msg', paSaison()?.publiee ? 'Saison enregistrée : les joueurs voient les changements.' : 'Saison enregistrée. Ses paiements sont toujours un brouillon.', true);
  paAlertes();
};
window.paPublier = async oui => {
  if(!isAdmin() || (!oui && !paQuitterOk())) return;
  if(oui && !(await paEnregistrerReglages())) return;
  const { error } = await sb.rpc('publier_saison', { p_saison: PA.saisonId, p_publiee: oui });
  await paCharger();
  await paSyncSaisons();
  if(error) return say('pa-p-msg', 'Erreur : ' + error.message, false);
  say('pa-p-msg', oui ? 'Saison publiée : les joueurs voient leurs paiements.' : 'Publication retirée : les joueurs ne voient plus les paiements de cette saison.', true);
  paAlertes();
};
// Formulaire « Nouvelle saison » dans la boîte Saison (même modèle que « + Nouveau match »)
// Reprise : les joueurs de la saison affichée, à cocher, avec leur statut (modifiable) dans la nouvelle saison
window.paNouvelle = open => {
  $('pa-nouvelle').classList.toggle('hidden', !open);
  $('pa-btn-nouvelle').classList.toggle('hidden', open);
  if(open){
    $('pa-n-nom').value = ''; $('pa-n-debut').value = ''; $('pa-n-fin').value = '';
    $('pa-n-msg').textContent = '';
    const liste = [...S.players].sort((a, b) => (statutOf(a) === statutOf(b) ? 0 : statutOf(a) === 'Régulier' ? -1 : 1) || a.name.localeCompare(b.name, 'fr'));
    $('pa-n-reprise').classList.toggle('hidden', !liste.length);
    $('pa-n-reprise-titre').textContent = currentSaison ? `Reprendre des joueurs de « ${currentSaison.nom} »` : 'Reprendre des joueurs';
    $('pa-n-liste').innerHTML = liste.map(p => `<label class="as-ligne"><input type="checkbox" value="${p.id}"><span>${esc(p.name)}</span>
      <select aria-label="Statut de ${esc(p.name)} dans la nouvelle saison"><option value="Régulier"${statutOf(p) === 'Régulier' ? ' selected' : ''}>Régulier</option><option value="Remplaçant"${statutOf(p) === 'Remplaçant' ? ' selected' : ''}>Remplaçant</option></select></label>`).join('');
    $('pa-n-nom').focus();
  }
};
window.paRepriseTous = oui => { document.querySelectorAll('#pa-n-liste input[type=checkbox]').forEach(c => { c.checked = oui; }); };
// Après un changement de nom, de dates ou de publication : sélecteur de saison à jour
async function paSyncSaisons(){
  await chargerSaisons(currentSaison && currentSaison.id);
}
window.paCreerSaison = async () => {
  if(!isAdmin()) return;
  const nom = $('pa-n-nom').value.trim(), debut = $('pa-n-debut').value, fin = $('pa-n-fin').value;
  if(!nom) return say('pa-n-msg', 'Entre le nom de la saison.', false);
  if(!debut || !fin || fin < debut) return say('pa-n-msg', 'Vérifie les dates de début et de fin.', false);
  if(!paQuitterOk()) return;
  const reprendre = [...document.querySelectorAll('#pa-n-liste .as-ligne')].filter(l => l.querySelector('input').checked)
    .map(l => ({ player_id: l.querySelector('input').value, statut: l.querySelector('select').value }));
  const { data, error } = await sb.rpc('creer_saison', { p_league: currentLeague.id, p_nom: nom, p_debut: debut, p_fin: fin, p_reprendre: reprendre });
  if(error) return say('pa-n-msg', 'Erreur : ' + error.message, false);
  PA.vue = 'reglages';
  paNouvelle(false);
  // Bascule vers la nouvelle saison (effectif, matchs, paiements)
  await chargerSaisons(data);
  await rechargerSaison();
  say('pa-s-msg', `Saison « ${nom} » créée${reprendre.length ? ` avec ${reprendre.length} joueur${reprendre.length > 1 ? 's' : ''} repris` : ''}. Pour les paiements, entre le total et les échéances. Pour inviter d’autres joueurs : Gestion › Accès.`, true);
};
window.paSupprimerBrouillon = async () => {
  const s = paSaison(); if(!s || s.publiee) return;
  if(saisonsLigue.length < 2) return say('pa-p-msg', 'C’est la seule saison de la ligue : elle ne peut pas être supprimée.', false);
  if(!confirm(`Supprimer la saison « ${s.nom} » ? Son effectif, ses échéances et ses parts seront effacés.`)) return;
  const { data, error } = await sb.from('saisons').delete().eq('id', s.id).select('id');
  if(error || !data || !data.length) return say('pa-p-msg', 'Suppression impossible' + (error ? ' : ' + error.message : ' : la saison a déjà des matchs ou un paiement inscrit.'), false);
  await chargerSaisons();
  await rechargerSaison();
};
// Joueurs de la saison : changements dans le brouillon, enregistrés avec « Enregistrer la saison »
window.paPart = (pid, v) => {
  const p = PA.parts.find(x => x.id === pid); if(!p) return;
  p.part = Number(v);
  const b = PA.parts.find(x => x.remplace === pid);
  if(b){ b.part = p.part; paRendreParts(); } // le remplaçant reprend la même part
  paMajCalculs();
};
window.paRetirerJoueur = pid => {
  const nom = nomJoueurPa(pid);
  const msg = (t, ok) => say($('pa-j-msg') ? 'pa-j-msg' : 'pa-pj-msg', t, ok);
  // Refusé aussi par la base : un joueur qui a payé une échéance reste dans la saison (on inscrit son départ)
  if(PA.suivi.some(r => r.player_id === pid && r.echeance_id && r.paiement_id))
    return msg(`${nom} a déjà payé une échéance : impossible de le retirer. Inscris plutôt son départ (date de départ ci-dessus).`, false);
  PA.parts = PA.parts.filter(p => p.id !== pid);
  PA.parts.forEach(p => { if(p.remplace === pid) p.remplace = null; }); // son remplaçant devient un joueur ordinaire
  PA.pjOuvert = null;
  paRendreParts(); paMajCalculs();
  say('pa-pj-msg', `${nom} sera retiré de la saison. Appuie sur « Enregistrer la saison » pour confirmer.`, true);
};
// Saison commencée : le joueur paie à partir d'aujourd'hui (date modifiable avec ✎)
function paAjouterIds(ids){
  const s = paSaison(), auj = aujourdhui();
  const arrivee = s && auj > s.date_debut ? auj : null;
  ids.forEach(id => PA.parts.push({ id, part: 1, arrivee, depart: null, mode: 'repartir', remplace: null }));
  paRendreParts(); paMajCalculs();
  say('pa-pj-msg', `${ids.map(nomJoueurPa).join(', ')} : ajouté${ids.length > 1 ? 's' : ''}${arrivee ? `, avec des paiements à partir d’aujourd’hui (${fmtJour(arrivee)}) ; touche ✎ pour changer la date` : ''}. Appuie sur « Enregistrer la saison » pour confirmer.`, true);
}
window.paAjouterJoueur = () => { const pid = $('pa-ajout').value; if(pid) paAjouterIds([pid]); };
window.paAjouterNouveaux = () => { const ids = paRegHorsSaison().map(p => p.id); if(ids.length) paAjouterIds(ids); };

/* Alerte (tous les onglets) et badge de l'onglet Paiements */
// Alerte fermée pour la visite : propre à la ligue et au compte connecté
// (un autre compte ouvert dans le même onglet du navigateur voit son alerte)
const paCleAlerte = lid => 'fp-pa-alerte-' + lid + '-' + (currentUser ? currentUser.id : '');
async function paAlertes(){
  if(!currentLeague || !sb) return;
  const lid = currentLeague.id;
  let nb = 0, texte = '', grave = false;
  if(isAdmin()){
    const { data, error } = await sb.rpc('alertes_paiements', { p_league: lid });
    if(error) return;
    const a = (data && data[0]) || { en_retard: 0, bientot: 0 };
    nb = a.en_retard + a.bientot; grave = a.en_retard > 0;
    texte = [a.en_retard ? `${a.en_retard} paiement${a.en_retard > 1 ? 's' : ''} en retard` : '',
             a.bientot ? `${a.bientot} paiement${a.bientot > 1 ? 's' : ''} d${a.bientot > 1 ? 'us' : 'û'} d’ici 2 semaines` : ''].filter(Boolean).join(', ');
  } else {
    const { data, error } = await sb.rpc('mes_paiements', { p_league: lid });
    if(error) return;
    const auj = aujourdhui();
    const items = (data || []).filter(r => enAlerte(r, auj)).sort((a, b) => a.date_due < b.date_due ? -1 : 1);
    const retard = items.filter(r => joursAvant(r.date_due, auj) < 0);
    nb = items.length; grave = retard.length > 0;
    if(retard.length === 1) texte = `Paiement en retard : ${argent(resteDu(retard[0]))} dû le ${fmtJour(retard[0].date_due)}.`;
    else if(retard.length) texte = `${retard.length} paiements en retard (${argent(somme(retard, resteDu))}).`;
    else if(items.length) texte = `Paiement de ${argent(resteDu(items[0]))} dû le ${fmtJour(items[0].date_due)}.` + (items.length > 1 ? ` (et ${items.length - 1} autre${items.length > 2 ? 's' : ''})` : '');
  }
  if(!currentLeague || currentLeague.id !== lid) return;
  // Rouge s'il y a un retard, orange s'il n'y a que des paiements à venir
  document.querySelectorAll('.pa-badge').forEach(b => {
    b.textContent = nb; b.classList.toggle('hidden', !nb); b.classList.toggle('bientot', !grave);
    b.title = texte; b.setAttribute('aria-label', texte);
  });
  let ferme = false;
  try{ ferme = sessionStorage.getItem(paCleAlerte(lid)) === '1'; }catch(e){}
  const box = $('pa-alerte');
  box.classList.toggle('hidden', !texte || ferme);
  box.classList.toggle('grave', grave);
  box.innerHTML = texte ? `<span class="pa-alerte-txt">${esc(texte)}</span><button class="mini" onclick="paVoir()">Voir</button><button class="pa-alerte-x" onclick="paFermerAlerte()" aria-label="Fermer l’alerte">×</button>` : '';
}
window.paVoir = () => { showTab('paiements'); hautDePage(); };
// Fermée pour la visite en cours seulement : elle revient à la prochaine ouverture de l'app
window.paFermerAlerte = () => {
  try{ sessionStorage.setItem(paCleAlerte(currentLeague.id), '1'); }catch(e){}
  $('pa-alerte').classList.add('hidden');
};
// Rafraîchissement automatique (60 s) : pas pendant une saisie
function paRafraichir(){
  paAlertes();
  if($('tab-paiements').classList.contains('hidden') || !PA) return;
  if(isAdmin() && (PA.vue === 'reglages' || PA.ouvert || PA.rappel)) return;
  paCharger();
}

/* ---------- init ---------- */
buildPosForm();
$('sort-mode').onchange = e => { sortMode = e.target.value; renderPlayers(); };
document.title = APP_NAME;
document.querySelectorAll('.app-name').forEach(el => { el.textContent = APP_NAME; });
DEFAULT_LOGO = $('lg-logo').innerHTML;
$('c-logo').onchange = e => { const f = e.target.files[0]; if(f) readLogo(f); };
buildCreateForm();
document.getElementById('sugg-input').addEventListener('keydown', e => { if(e.key==='Enter') addSuggestion(); });
buildJoinForm();
buildFicheForm();
boot();
