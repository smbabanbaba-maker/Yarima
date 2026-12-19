// Presentation only. Server authentication and purchase PIN checks remain mandatory.
export function isNativeEntry(pathname='',agent=''){
 return /^\/app\/?$/.test(pathname)||/\bEL_YARIMA_ANDROID\/\d+(?:\.\d+){1,2}\b/i.test(agent);
}
export function authSurface({user,publicAuthMode,nativeEntry}){
 if(publicAuthMode==='reset'||publicAuthMode==='forgot')return 'auth';
 if(user)return 'dashboard';
 return publicAuthMode||nativeEntry?'auth':'landing';
}
