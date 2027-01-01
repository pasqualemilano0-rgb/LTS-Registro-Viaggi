// Isolated UX simulation only. This module cannot establish an LTS session.
export const initialDemo = () => ({screen:'login',enrolled:false,busy:false,notice:'',simulated:true});
export function demoTransition(state,event) {
  const next={...state,notice:''};
  switch(event) {
    case 'password-demo':
      if(state.screen!=='login')return state;
      return {...next,screen:'profile',notice:'Accesso simulato con credenziali esistenti.'};
    case 'enrol':
      if(state.screen!=='profile'||state.enrolled)return state;
      return {...next,screen:'activation',notice:'Conferma sul dispositivo (simulazione).'};
    case 'confirm-enrol':
      if(state.screen!=='activation')return state;
      return {...next,screen:'profile',enrolled:true,notice:'Passkey attiva nella simulazione.'};
    case 'cancel-enrol':
      if(state.screen!=='activation')return state;
      return {...next,screen:'profile',notice:'Attivazione annullata.'};
    case 'logout':
      if(state.screen!=='profile')return state;
      return {...next,screen:'login'};
    case 'passkey-demo':
      if(state.screen!=='login')return state;
      return state.enrolled?{...next,screen:'verification'}:{...next,notice:'Nessuna passkey demo. Usa le credenziali.'};
    case 'confirm-passkey':
      if(state.screen!=='verification'||!state.enrolled)return state;
      return {...next,screen:'profile',notice:'Verifica simulata completata. Nessun accesso reale.'};
    case 'cancel-passkey':
      if(state.screen!=='verification')return state;
      return {...next,screen:'login',notice:'Accesso annullato. Usa le credenziali.'};
    case 'remove':
      if(state.screen!=='profile'||!state.enrolled)return state;
      return {...next,screen:'removal'};
    case 'confirm-remove':
      if(state.screen!=='removal')return state;
      return {...next,screen:'profile',enrolled:false,notice:'Passkey demo rimossa. Le credenziali restano disponibili.'};
    case 'cancel-remove':
      if(state.screen!=='removal')return state;
      return {...next,screen:'profile'};
    default:return state;
  }
}
