
let residentClientPromise;

function setAuthStatus(message, isError=false) {
  const status=document.getElementById('authStatus');
  if(!status)return;
  status.textContent=message;
  status.style.color=isError?'#ff8a8a':'var(--muted)';
}

function getResidentClient() {
  if(!residentClientPromise){
    residentClientPromise=window.WatchtowerSupabase.getClient().catch(error=>{
      residentClientPromise=undefined;
      setAuthStatus('Resident sign-in is temporarily unavailable. Try again shortly.',true);
      console.error('Resident authentication initialization failed:',error);
      throw error;
    });
  }
  return residentClientPromise;
}

function switchTab(tab, btn) {
  document.querySelectorAll('.wtab').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
  document.getElementById('tab-'+tab).classList.add('active');
  btn.classList.add('active');
}

async function createResident(subscriber) {
  let sb;
  try{sb=await getResidentClient();}catch{return;}
  const name=document.getElementById('fname').value.trim();
  const email=document.getElementById('femail').value.trim().toLowerCase();
  const address=document.getElementById('faddress').value.trim();
  const zip=document.getElementById('fzip').value.trim();
  const pass=document.getElementById('fpass').value;
  if(!name||!email){alert('Please enter your name and email.');return;}
  if(!pass||pass.length<8){alert('Please set a password (at least 8 characters). You will use it to log in.');return;}
  if(subscriber && !address){alert('Address is required for driveway pickup service.');return;}

  const { data:auth, error:authErr } = await sb.auth.signUp({
    email, password: pass,
    options: { data:{ name, address, zip }, emailRedirectTo:new URL('/index.html',location.origin).href }
  });
  if (authErr) {
    if((authErr.message||'').toLowerCase().includes('already')) alert("Welcome back! You're already signed up with that email - log in below, or tap \"Trouble signing in?\" for a link instead of a password.");
    else { alert('Signup failed: '+authErr.message); console.error(authErr); }
    return;
  }

  // The residents row is created server-side by the on_auth_user_created_resident
  // trigger, from the name/address/zip passed as signUp metadata above. The
  // client no longer inserts or selects residents here -- doing so required the
  // table to be readable by anon, which exposed every resident's name, email,
  // home address and Stripe customer id to anyone holding the publishable key.
  //
  // wallet_id is only ever generated on first insert, so a resident's WTWR
  // history is never disconnected by a repeat signup.
  const inNow = !!auth.session;
  let walletId = null;

  if (inNow) {
    // Signed in already (no email confirmation step), so the scoped
    // "residents select own row" policy lets us read our own wallet id back.
    const { data: mine } = await sb.from('residents')
      .select('wallet_id').eq('user_id', auth.user.id).maybeSingle();
    walletId = mine && mine.wallet_id;
  }

  if (subscriber) {
    // Subscriber is a paid upgrade and is set by the Stripe checkout flow
    // below, not by this form -- the client must not be able to grant it.
    console.info('[signup] subscriber requested; confirmed on Stripe checkout');
  }

  document.getElementById('emailSuccessAddr').textContent =
    (walletId ? 'Wallet ID: ' + walletId : 'Your Wallet ID is in your account once you sign in.')
    + (subscriber ? ' (Driveway subscriber - $4.99/mo)' : '')
    + (inNow ? '' : '  -  Check your email to confirm.');
  document.getElementById('emailForm').style.display='none';
  document.getElementById('emailSuccess').classList.add('show');
  if (subscriber && !document.getElementById('stripeNote')) {
    const note=document.createElement('p');
    note.id='stripeNote';
    note.style.cssText='font-size:13px;color:var(--muted);margin-top:12px;line-height:1.5;';
    note.textContent='Your subscription is handled through secure Stripe checkout when you tap the subscription button above.';
    document.getElementById('emailSuccess').appendChild(note);
  }
}

function createEmailWallet() { createResident(false); }
function togglePw(id,btn){const el=document.getElementById(id);if(!el)return;if(el.type==='password'){el.type='text';btn.textContent='hide';}else{el.type='password';btn.textContent='show';}}
async function loginUser(){
  const button=document.getElementById('loginButton');
  if(button.disabled) return;
  const email=document.getElementById('loginEmail').value.trim();
  const pass=document.getElementById('loginPass').value;
  if(!email||!pass){setAuthStatus('Enter your email and password.',true);return;}
  button.disabled=true;
  setAuthStatus('Signing in…');
  try {
    const sb=await getResidentClient();
    const {data,error}=await sb.auth.signInWithPassword({email,password:pass});
    if(error||!data?.session){setAuthStatus('Sign-in failed. Check your email and password, or request a sign-in link.',true);return;}
    showLoggedIn();
  } catch {
    setAuthStatus('Resident sign-in is temporarily unavailable. Try again shortly.',true);
  } finally {
    button.disabled=false;
  }
}
async function forgotPassword(){
  let sb;
  try{sb=await getResidentClient();}catch{return;}
  const email=(document.getElementById('loginEmail').value||document.getElementById('femail').value||'').trim();
  if(!email){alert('Type your email in the login box first, then tap Forgot password.');return;}
  const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:new URL('/index.html',location.origin).href});
  if(error){alert('Could not send reset link: '+error.message);return;}
  alert('Reset link sent to '+email+'. Check your inbox and spam folder.');
}
async function sendMagicLink(){
  let sb;
  try{sb=await getResidentClient();}catch{return;}
  const email=(document.getElementById('loginEmail').value||document.getElementById('femail').value||'').trim().toLowerCase();
  if(!email){alert('Type your email in the login box first, then tap "Get a link instead".');return;}
  const redirect = new URL('/index.html', location.origin);
  if (residentReturn()) redirect.searchParams.set('return', residentReturn());
  for (const [key, value] of Object.entries(window.WatchtowerMetrics?.attribution || {})) redirect.searchParams.set(key, value);
  const {error}=await sb.auth.signInWithOtp({
    email,
    options:{ shouldCreateUser:false, emailRedirectTo:redirect.href }
  });
  if(error){
    const m=(error.message||'').toLowerCase();
    if(m.includes('signup') || m.includes('not found') || m.includes('not allowed')){
      alert('No account found for that email. Use "Join Free" above to create one.');
    } else {
      alert('Could not send sign-in link: '+error.message);
    }
    return;
  }
  alert('Sign-in link sent to '+email+'. Check your inbox and spam folder, then tap the link to log in.');
}
function residentReturn(){
  const value=new URLSearchParams(location.search).get('return');
  return ['scanner','collections','driver'].includes(value) ? value : null;
}
function residentDestination(){
  const target=residentReturn();
  if(target==='collections') return '/scanner.html#collections';
  if(target==='driver') return '/job.html';
  return target==='scanner' ? '/scanner.html' : '/resident.html';
}
function showLoggedIn(){
  location.assign(residentDestination());
}
getResidentClient().then(async sb=>{
  let recoveringPassword=new URLSearchParams(location.hash.slice(1)).get('type')==='recovery';
  sb.auth.onAuthStateChange((event)=>{
    if(event==='PASSWORD_RECOVERY'){
      recoveringPassword=true;
      setTimeout(async ()=>{
        const np=prompt('Enter a new password (at least 8 characters):');
        if(!np) return;
        if(np.length<8){setAuthStatus('Enter at least 8 characters.',true);return;}
        const {error}=await sb.auth.updateUser({password:np});
        if(error){setAuthStatus('Could not update your password. Request a new reset link.',true);return;}
        showLoggedIn();
      },0);
    }
  });
  if(location.hash==='#resident-sign-in' || recoveringPassword) return;
  const {data:{session},error}=await sb.auth.getSession();
  if(error||!session||recoveringPassword) return;
  const {data:{user},error:userError}=await sb.auth.getUser(session.access_token);
  if(!recoveringPassword && !userError && user && user.id === session.user?.id) {
    document.getElementById('my-dashboard').hidden=false;
    document.getElementById('wallet-section').hidden=true;
    if(residentReturn()) showLoggedIn();
  }
}).catch(()=>{});

async function subscribeStripe(event) {
  const name=document.getElementById('fname').value.trim();
  const email=document.getElementById('femail').value.trim();
  const address=document.getElementById('faddress').value.trim();
  if(!name||!email){alert('Please fill in your name and email first.');return;}
  if(!address){alert('Address is required for driveway pickup.');return;}
  const button=event?.currentTarget || document.querySelector('#wallet-section .primary-btn');
  const original=button?.textContent || 'GET WEEKLY PICKUP — $4.99/MO →';
  if(button){button.disabled=true; button.textContent='OPENING SECURE CHECKOUT…';}
  try{
    const response=await fetch('/api/create-checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,email,address,zip:document.getElementById('fzip').value.trim()})});
    const data=await response.json();
    if(!response.ok||!data.url)throw new Error(data.error||'Unable to start checkout.');
    window.location.href=data.url;
  }catch(error){
    alert(error.message||'Unable to start checkout. Please try again.');
    if(button){button.disabled=false; button.textContent=original;}
  }
}
async function connectMetaMask() {
  if(typeof window.ethereum==='undefined'){alert('MetaMask not detected. On mobile, open this page inside the MetaMask browser, or use Trust Wallet / Coinbase Wallet.');return;}
  try{
    const accounts=await window.ethereum.request({method:'eth_requestAccounts'});
    const addr=accounts[0];
    try{await window.ethereum.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x2105'}]});}
    catch(e){await window.ethereum.request({method:'wallet_addEthereumChain',params:[{chainId:'0x2105',chainName:'Base',nativeCurrency:{name:'ETH',symbol:'ETH',decimals:18},rpcUrls:['https://mainnet.base.org'],blockExplorerUrls:['https://basescan.org']}]});}
    showCryptoSuccess(addr);
  }catch(e){alert('Connection cancelled.');}
}
function connectWalletConnect(){alert('Trust Wallet / Coinbase Wallet connection coming at launch. For now use email signup or MetaMask browser.');}
function showCryptoSuccess(addr){
  document.getElementById('cryptoAddr').textContent=addr;
  document.getElementById('cryptoSuccess').classList.add('show');
  document.querySelectorAll('.wallet-connect-btn').forEach(b=>b.style.display='none');
}
function formatCard(el){let v=el.value.replace(/\D/g,'').substring(0,16);el.value=v.replace(/(.{4})/g,'$1 ').trim();}
function formatExp(el){let v=el.value.replace(/\D/g,'');if(v.length>=2)v=v.substring(0,2)+'/'+v.substring(2,4);el.value=v;}

;

(function(){
  // ---- Operator access: on-screen modal (big tap target) instead of native prompt() ----
  window.enterTerminal=function(){location.assign('/terminal.html');};
  window.enterBusiness=function(){ location.href='business.html'; };
})();
