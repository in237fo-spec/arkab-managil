import 'react-native-url-polyfill/auto';
import React, {useState, useEffect, useRef} from 'react';
import {
  View, Text, TextInput, TouchableOpacity, Pressable,
  ScrollView, Image, StyleSheet,
  ActivityIndicator, StatusBar, AppState, Linking, Alert
} from 'react-native';
import {SafeAreaProvider, SafeAreaView}
  from 'react-native-safe-area-context';
import * as SecureStore from 'expo-secure-store';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import {coordinate,estimateFare,useNearbyVehicles,useAvailableDriverLocation,useRidePush} from './rideFeatures';
import {Map, Camera, Marker} from '@maplibre/maplibre-react-native';
import {createClient} from '@supabase/supabase-js';

import {theme} from './theme';

const G = theme.colors.brand;
const Y = theme.colors.accent;
const CENTER = [32.98, 14.25];

const db = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL ||
  'https://hfhkscqmsmxsxzjfxzew.supabase.co',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  'sb_publishable_F9NNkmsikUX_jcNK8zgjOw_hFotc3Pf',
  {
    auth: {
      storage: {
        getItem: k => SecureStore.getItemAsync(k),
        setItem: (k,v) => SecureStore.setItemAsync(k,v),
        removeItem: k => SecureStore.deleteItemAsync(k)
      },
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  }
);

const DRIVER_LOCATION_TASK = 'arkab-driver-background-location-v1';
const ACTIVE_RIDE_KEY = 'arkab.background.activeRideId';
const ACTIVE_DRIVER_KEY = 'arkab.background.driverId';

if (!TaskManager.isTaskDefined(DRIVER_LOCATION_TASK)) {
  TaskManager.defineTask(DRIVER_LOCATION_TASK, async ({data,error}) => {
    if (error || !data?.locations?.length) return;
    try {
      const rideId = await SecureStore.getItemAsync(ACTIVE_RIDE_KEY);
      const driverId = await SecureStore.getItemAsync(ACTIVE_DRIVER_KEY);
      if (!rideId || !driverId) {
        await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>{});
        return;
      }
      const {data:ride,error:rideError} = await db.from('rides')
        .select('id,status,driver_id').eq('id',rideId).eq('driver_id',driverId).maybeSingle();
      if (rideError || !ride || !['accepted','arrived','in_progress'].includes(ride.status)) {
        await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>{});
        await SecureStore.deleteItemAsync(ACTIVE_RIDE_KEY);
        await SecureStore.deleteItemAsync(ACTIVE_DRIVER_KEY);
        return;
      }
      const latest = data.locations[data.locations.length-1];
      const {error:saveError} = await db.from('ride_locations').upsert({
        ride_id:rideId, driver_id:driverId, latitude:latest.coords.latitude,
        longitude:latest.coords.longitude,
        updated_at:new Date(latest.timestamp || Date.now()).toISOString()
      });
      if (saveError) throw saveError;
    } catch (_) { /* next background location event retries */ }
  });
}

const states = {
  requested: 'بانتظار العروض',
  accepted: 'تم الاتفاق',
  arrived: 'وصل الكابتن',
  in_progress: 'الرحلة جارية',
  completed: 'مكتملة',
  cancelled: 'ملغاة'
};

const activeStates = [
  'accepted', 'arrived', 'in_progress'
];

function check({data,error}) {
  if (error) throw error;
  return data;
}

function Button({children,onPress,secondary,disabled,selected,accessibilityLabel}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{disabled:!!disabled,selected:!!selected}}
      style={({pressed})=>[
        s.button,
        secondary && s.secondary,
        selected && s.buttonSelected,
        disabled && s.buttonDisabled,
        pressed && !disabled && s.buttonPressed
      ]}>
      <Text style={[s.buttonText,secondary && s.secondaryText]}>{children}</Text>
    </Pressable>
  );
}

function Field({
  label,value,onChangeText,
  keyboardType='default',secure=false,placeholder,maxLength
}) {
  return (
    <View style={{gap:6}}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        style={s.input}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        secureTextEntry={secure}
        placeholder={placeholder}
        maxLength={maxLength}
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={label}
      />
    </View>
  );
}

function distanceKm(a,b) {
  if (!a || !b) return 0;
  const rad = v => v * Math.PI / 180;
  const dLat = rad(b[1]-a[1]);
  const dLng = rad(b[0]-a[0]);

  const x =
    Math.sin(dLat/2)**2 +
    Math.cos(rad(a[1])) *
    Math.cos(rad(b[1])) *
    Math.sin(dLng/2)**2;

  return 12742 * Math.asin(Math.sqrt(Math.min(1,x)));
}

function Pin({id,point,color,label}) {
  if (!point) return null;

  return (
    <Marker id={id} lngLat={point}>
      <View style={[s.pin,{backgroundColor:color}]}>
        <Text style={{color:theme.colors.white,fontWeight:'bold'}}>
          {label}
        </Text>
      </View>
    </Marker>
  );
}

function RideMap({
  pickup,destination,driver,onSelect,nearby=[],nearbyAnchor
}) {
  const center = pickup || driver || destination || nearbyAnchor || CENTER;

  return (
    <View style={s.mapBox}>
      <Map
        style={s.map}
        mapStyle="https://tiles.openfreemap.org/styles/liberty"
        onPress={e => {
          const p = e.nativeEvent.lngLat;
          if (onSelect && Array.isArray(p)) onSelect(p);
        }}>
        <Camera
          initialViewState={{
            center,
            zoom:14
          }}
        />

        {nearby.map(cell=>(
          <Pin key={cell.kind+'-'+cell.lat+'-'+cell.lng}
            id={'nearby-'+cell.kind+'-'+cell.lat+'-'+cell.lng}
            point={[cell.lng,cell.lat]}
            color={cell.kind==='rickshaw'?theme.colors.brandMid:theme.colors.cargo}
            label={(cell.kind==='rickshaw'?'🛺':'📦')+(cell.vehicle_count>1?' '+cell.vehicle_count:'')}/>
        ))}
        <Pin id="pickup" point={pickup}
          color={G} label="1"/>

        <Pin id="destination" point={destination}
          color={theme.colors.destination} label="2"/>

        <Pin id="driver" point={driver}
          color={theme.colors.info} label="🛺"/>
      </Map>

      <Text style={s.attribution}>
        © OpenStreetMap contributors • OpenFreeMap
      </Text>
    </View>
  );
}

async function getGPS() {
  const p = await Location.requestForegroundPermissionsAsync();

  if (p.status !== 'granted') {
    throw Error('يرجى السماح بالوصول إلى الموقع');
  }

  const result = await Location.getCurrentPositionAsync({
    accuracy: Location.Accuracy.Balanced
  });

  return [
    result.coords.longitude,
    result.coords.latitude
  ];
}

function Main() {
  const [session,S] = useState(null);
  const [profile,P] = useState(null);
  const [loading,L] = useState(true);

  const [mode,SM] = useState('login');
  const [email,SE] = useState('');
  const [password,SW] = useState('');
  const [otp,O] = useState('');
  const [phone,F] = useState('+249');
  const [name,N] = useState('');
  const [role,R] = useState('passenger');

  const [driver,SD] = useState(null);
  const [vehicles,SV] = useState([]);
  const [plate,SP] = useState('');
  const [driverPhone,SDriverPhone] = useState('');

  const [pickup,A] = useState('');
  const [dest,B] = useState('');
  const [pickupPoint,AP] = useState(null);
  const [destPoint,BP] = useState(null);
  const [selectPoint,SEL] = useState('pickup');
  const [mapKey,MK] = useState(0);
  const [vehicle,V] = useState('rickshaw');
  const [price,Q] = useState('');
  const [pickupNote,setPickupNote] = useState('');
  const [nearbyAnchor,setNearbyAnchor] = useState(null);
  const [forSomeone,setForSomeone] = useState(false);
  const [recipientPhone,setRecipientPhone] = useState('+249');
  const [cargoDescription,setCargoDescription] = useState('');
  const [cargoPhoto,setCargoPhoto] = useState(null);
  const [openedPhoto,setOpenedPhoto] = useState(null);
  const submittedDraft = useRef(null);
  const [pricing,setPricing] = useState([]);
  const [savedRides,setSavedRides] = useState([]);
  const [notifications,setNotifications] = useState([]);
  const [focusedRide,setFocusedRide] = useState(null);

  const [trips,U] = useState([]);
  const [offers,H] = useState([]);
  const [bid,J] = useState({});
  const [tab,D] = useState('home');

  const [busy,K] = useState(false);
  const [err,E] = useState('');
  const [notice,SN] = useState('');

  const [activeRide,AR] = useState(null);
  const previousActive = useRef(null);
  useEffect(()=>{
    if(profile?.role==='passenger' && previousActive.current && !activeRide) D('home');
    previousActive.current=activeRide?.id || null;
  },[activeRide?.id,profile?.role]);
  const [activeDriver,ADR] = useState(null);
  const [activeVehicle,AV] = useState(null);
  const [ratedRides,RR] = useState([]);
  const [ratingDraft,RD] = useState({});
  const [driverPoint,DP] = useState(null);
  const [locationTime,LT] = useState(0);
  const [locationState,setLocationState] = useState('waiting');
  const [sharing,SH] = useState(false);
  const watchRef = useRef(null);
  const sharingRef = useRef(false);
  const lastSent = useRef(0);

  const km = distanceKm(pickupPoint,destPoint);
  const estimate = estimateFare(pricing,vehicle,pickupPoint && destPoint ? km : null);
  const userId = session?.user.id;
  const nearby = useNearbyVehicles(db,profile?.role==='passenger' && !activeRide && tab==='home' ? userId : null,pickupPoint || nearbyAnchor);
  const nearbyCount = kind => nearby.rows.filter(row=>row.kind===kind)
    .reduce((total,row)=>total+row.vehicle_count,0);
  useAvailableDriverLocation(db,profile?.role==='driver' && driver?.approved && driver?.online && !activeRide ? userId : null,E);
  const push = useRidePush(db,profile?.id===userId ? userId : null,openRide);
  const orderedTrips = focusedRide
    ? [...trips.filter(ride=>ride.id===focusedRide),...trips.filter(ride=>ride.id!==focusedRide)]
    : trips;

  function openRide(rideId) {
    setFocusedRide(rideId);
    D('trips');
  }
  useEffect(()=>{ if(profile?.contact_phone) SDriverPhone(profile.contact_phone); },[profile?.id]);

  useEffect(()=>{
    if (!userId || profile?.role!=='passenger') return;
    let cancelled=false;
    async function locate() {
      if ((await Location.getForegroundPermissionsAsync()).status!=='granted') return;
      const result=await Location.getLastKnownPositionAsync({maxAge:60000,requiredAccuracy:200})
        || await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Balanced});
      if (!cancelled) {
        setNearbyAnchor([result.coords.longitude,result.coords.latitude]);
        MK(key=>key+1);
      }
    }
    void locate().catch(()=>{});
    return ()=>{cancelled=true;};
  },[userId,profile?.role]);

  function stopTracking() {
    sharingRef.current = false;
    watchRef.current?.remove();
    watchRef.current = null;
    SH(false);
  }

  async function run(fn) {
    K(true);
    E('');
    SN('');

    try {
      await fn();
    } catch(e) {
      E(e.message || 'تعذر الاتصال');
    } finally {
      K(false);
    }
  }

  async function authenticate() {
    const address=email.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
      throw Error('أدخل بريداً إلكترونياً صحيحاً');

    if (mode==='verify') {

      if (!/^\d{6,8}$/.test(otp.trim()))
        throw Error('أدخل رمز التحقق كاملاً');

      check(await db.auth.verifyOtp({
        email:address,
        token:otp.trim(),
        type:'email'
      }));

      O('');
      SW('');
      return;
    }

    if (password.length<8)
      throw Error('كلمة المرور 8 أحرف على الأقل');

    if (mode==='register') {
      const data = check(await db.auth.signUp({
        email:address,password
      }));

      if (!data.session) {
        O('');
        SM('verify');
        SN('تم طلب إرسال رمز التأكيد');
      }
    } else {
      check(await db.auth.signInWithPassword({
        email:address,password
      }));

      SW('');
    }
  }

  async function refresh() {
    if (!session) return;

    try {
      const id=session.user.id;

      const p=check(await db.from('profiles')
        .select('*').eq('id',id).maybeSingle());

      P(p);

      if (!p) return;

      const own=check(await db.from('rides')
        .select('*')
        .order('created_at',{ascending:false})
        .limit(50));

      let available=[];

      if (p.role==='driver') {
        const d=check(await db.from('drivers')
          .select('*').eq('id',id).maybeSingle());

        SD(d);

        SV(check(await db.from('vehicles')
          .select('*').eq('driver_id',id)));

        if (d?.approved && d?.online) {
          available=check(
            await db.rpc('available_ride_details')
          ).map(r=>({...r,status:'requested'}));
        }
      }

      U([
        ...own,
        ...available.filter(r=>
          !own.some(o=>o.id===r.id))
      ]);

      H(check(await db.from('ride_offers')
        .select('*')
        .order('created_at',{ascending:false})
        .limit(100)));

      const active=own.find(r=>
        activeStates.includes(r.status) || (p.role==='passenger' && r.status==='requested')
      );

      AR(active || null);
      if (p.role==='driver') {
        const running=await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>false);
        const storedRideId=await SecureStore.getItemAsync(ACTIVE_RIDE_KEY);
        if(running && (!active || active.driver_id!==id || storedRideId!==active.id)) {
          await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>{});
          await SecureStore.deleteItemAsync(ACTIVE_RIDE_KEY);
          await SecureStore.deleteItemAsync(ACTIVE_DRIVER_KEY); SH(false);
        } else SH(Boolean(running && active && storedRideId===active.id));
      }
      if (active?.driver_id) {
        const dp = check(await db.from('profiles').select('id,full_name,contact_phone,avatar_url').eq('id',active.driver_id).maybeSingle());
        const dv = check(await db.from('vehicles').select('kind,plate').eq('driver_id',active.driver_id).eq('approved',true).eq('kind',active.vehicle_kind).limit(2));
        ADR(dp); AV(dv?.length===1?dv[0]:null);
      } else { ADR(null); AV(null); }
      const ratings = check(await db.from('ratings').select('ride_id').eq('passenger_id',id));
      RR((ratings||[]).map(x=>x.ride_id));

      const [inboxResult,pricingResult,savedResult] = await Promise.all([
        db.from('notifications').select('id,ride_id,title,body,created_at')
          .eq('user_id',id).order('created_at',{ascending:false}).limit(30),
        p.role==='passenger' ? db.from('pricing').select('vehicle_kind,base_fare,per_km').eq('active',true) : null,
        p.role==='passenger' ? db.from('saved_rides').select('ride_id,rides(*)')
          .eq('user_id',id).order('created_at',{ascending:false}).limit(25) : null
      ]);
      if (!inboxResult.error) setNotifications(inboxResult.data || []);
      if (pricingResult && !pricingResult.error) setPricing(pricingResult.data || []);
      if (savedResult && !savedResult.error) setSavedRides((savedResult.data || []).map(row=>row.rides).filter(Boolean));

    } catch(e) {
      E(e.message);
    } finally {
      L(false);
    }
  }

  const act=fn=>run(async()=>{
    await fn();
    await refresh();
  });

  const rpc=(name,args)=>
    db.rpc(name,args).then(check);

  useEffect(()=>{
    db.auth.getSession().then(({data,error})=>{
      if(error) E(error.message);
      S(data.session);
      if(!data.session) L(false);
    }).catch(()=>L(false));

    const {data}=db.auth.onAuthStateChange((_,v)=>{
      S(v);

      if(!v){
        stopTracking();
        Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>{});
        SecureStore.deleteItemAsync(ACTIVE_RIDE_KEY).catch(()=>{});
        SecureStore.deleteItemAsync(ACTIVE_DRIVER_KEY).catch(()=>{});
        P(null);
        AR(null);
        DP(null);
        U([]);
        H([]);
        SD(null);
        SV([]);
        setNotifications([]);
        setSavedRides([]);
        setPricing([]);
        setNearbyAnchor(null);
        setFocusedRide(null);
        setOpenedPhoto(null);
        clearRideDraft();
        D('home');
        L(false);
      }
    });

    const app=AppState.addEventListener('change',state=>{
      if(state==='active'){
        db.auth.startAutoRefresh();
      }else{
        db.auth.stopAutoRefresh();
        stopTracking();
      }
    });

    return ()=>{
      data.subscription.unsubscribe();
      app.remove();
      stopTracking();
    };
  },[]);

  useEffect(()=>{
    if(!session) return;

    refresh();

    const timer=setInterval(refresh,12000);

    const channel=db.channel('arkab-'+session.user.id)
      .on('postgres_changes',{
        event:'*',schema:'public',table:'rides'
      },refresh)
      .on('postgres_changes',{
        event:'*',schema:'public',table:'ride_offers'
      },refresh)
      .on('postgres_changes',{
        event:'INSERT',schema:'public',table:'notifications',filter:'user_id=eq.'+session.user.id
      },refresh)
      .subscribe();

    return ()=>{
      clearInterval(timer);
      db.removeChannel(channel);
    };
  },[session?.user.id]);

  useEffect(()=>{
    stopTracking();
    DP(null);
    LT(0);
    setLocationState('waiting');

    if(!activeRide || !session) return;

    let cancelled=false;

    async function readLocation(){
      const {data,error}=await db
        .from('ride_locations')
        .select('latitude,longitude,updated_at')
        .eq('ride_id',activeRide.id)
        .maybeSingle();

      if(cancelled) return;

      if(error){
        DP(null);
        setLocationState('error');
        return;
      }
      if(!data){
        DP(null);
        LT(0);
        setLocationState('waiting');
        return;
      }
      const updatedAt=Date.parse(data.updated_at);
      if(!Number.isFinite(updatedAt)){
        DP(null);
        LT(0);
        setLocationState('error');
        return;
      }
      LT(updatedAt);
      if(Date.now()-updatedAt>45000){
        DP(null);
        setLocationState('stale');
        return;
      }
      DP([data.longitude,data.latitude]);
      setLocationState('live');
    }

    readLocation();

    const timer=setInterval(readLocation,10000);

    const channel=db.channel('loc-'+activeRide.id)
      .on('postgres_changes',{
        event:'*',
        schema:'public',
        table:'ride_locations',
        filter:'ride_id=eq.'+activeRide.id
      },readLocation)
      .subscribe();

    return ()=>{
      cancelled=true;
      stopTracking();
      clearInterval(timer);
      db.removeChannel(channel);
    };

  },[activeRide?.id,session?.user.id]);

  async function startSharing(){
    if(!activeRide || activeRide.driver_id!==session.user.id || !activeStates.includes(activeRide.status))
      throw Error('لا توجد رحلة نشطة مرتبطة بحسابك');
    const foreground=await Location.requestForegroundPermissionsAsync();
    if(foreground.status!=='granted') throw Error('يجب السماح بموقع الهاتف أثناء استخدام التطبيق');
    await new Promise((resolve,reject)=>Alert.alert(
      'السماح بمشاركة الموقع في الخلفية',
      'سيشارك أركب موقعك مع الراكب أثناء الرحلة النشطة فقط، حتى عند تصغير التطبيق أو إطفاء الشاشة. سيظهر إشعار دائم أثناء المشاركة.',
      [{text:'متابعة',onPress:resolve},{text:'إلغاء',style:'cancel',onPress:()=>reject(Error('تم إلغاء تفعيل تتبع الخلفية'))}]
    ));
    const background=await Location.requestBackgroundPermissionsAsync();
    if(background.status!=='granted') throw Error('فعّل إذن الموقع في الخلفية من إعدادات الهاتف');
    const running=await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK);
    if(running) await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);
    await SecureStore.setItemAsync(ACTIVE_RIDE_KEY,activeRide.id);
    await SecureStore.setItemAsync(ACTIVE_DRIVER_KEY,session.user.id);
    const current=await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.High});
    const {error:initialError}=await db.from('ride_locations').upsert({
      ride_id:activeRide.id,driver_id:session.user.id,
      latitude:current.coords.latitude,longitude:current.coords.longitude,
      updated_at:new Date(current.timestamp||Date.now()).toISOString()
    });
    if(initialError) throw initialError;
    const options={accuracy:Location.Accuracy.High,timeInterval:7000,distanceInterval:10,
      deferredUpdatesInterval:10000,pausesUpdatesAutomatically:false,showsBackgroundLocationIndicator:true};
    if(Platform.OS==='android') options.foregroundService={
      notificationTitle:'أركب | مشاركة موقع الرحلة',
      notificationBody:'موقعك يُشارك مع الراكب أثناء الرحلة النشطة فقط',
      notificationColor:G,killServiceOnDestroy:false
    };
    try {
      await Location.startLocationUpdatesAsync(DRIVER_LOCATION_TASK,options);
      SH(true); SN('بدأ التتبع في الخلفية. سيظل الإشعار ظاهراً حتى انتهاء الرحلة.');
    } catch(e) {
      await SecureStore.deleteItemAsync(ACTIVE_RIDE_KEY);
      await SecureStore.deleteItemAsync(ACTIVE_DRIVER_KEY); throw e;
    }
  }

  async function stopSharing(){
    stopTracking();
    const running=await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK).catch(()=>false);
    if(running) await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);
    await SecureStore.deleteItemAsync(ACTIVE_RIDE_KEY);
    await SecureStore.deleteItemAsync(ACTIVE_DRIVER_KEY);
    if(activeRide && activeRide.driver_id===session?.user.id){
      const {error}=await db.from('ride_locations').update({updated_at:new Date(0).toISOString()})
        .eq('ride_id',activeRide.id).eq('driver_id',session.user.id);
      if(error) E(error.message);
    }
    DP(null); SH(false);
  }

  function swapRoute() {
    const previousPickup=pickupPoint;
    const previousDestination=destPoint;
    const previousPickupName=pickup;
    const previousDestinationName=dest;
    AP(previousDestination);
    BP(previousPickup);
    A(previousDestinationName);
    B(previousPickupName);
    setPickupNote('');
    SEL('pickup');
    MK(key=>key+1);
  }

  function clearRideDraft() {
    A('');
    B('');
    AP(null);
    BP(null);
    Q('');
    SEL('pickup');
    setPickupNote('');
    setForSomeone(false);
    setRecipientPhone('+249');
    setCargoDescription('');
    setCargoPhoto(null);
    submittedDraft.current=null;
  }

  function repeatRide(ride) {
    clearRideDraft();
    A(ride.pickup);
    B(ride.destination);
    AP(coordinate(ride.pickup_lng,ride.pickup_lat));
    BP(coordinate(ride.destination_lng,ride.destination_lat));
    V(ride.vehicle_kind);
    setPickupNote(ride.pickup_note || '');
    setCargoDescription(ride.cargo_description || '');
    MK(key=>key+1);
    D('home');
  }

  async function chooseCargoPhoto() {
    const photo = await ImagePicker.launchImageLibraryAsync({
      mediaTypes:['images'], quality:0.55, base64:true, allowsEditing:true
    });
    if (photo.canceled) return;
    const image = photo.assets[0];
    if (!image?.base64 || image.base64.length > 5500000)
      throw Error('اختر صورة حمولة أصغر من 4 ميغابايت');
    setCargoPhoto(image);
  }

  async function viewCargoPhoto(ride) {
    const photo = check(await db.storage.from('ride-cargo').createSignedUrl(ride.cargo_photo_path,60));
    setOpenedPhoto({rideId:ride.id,url:photo.signedUrl});
  }

  async function requestRide() {
    if (!pickupPoint || !destPoint) throw Error('حدد نقطتي الرحلة على الخريطة');
    if (!pickup.trim() || !dest.trim()) throw Error('أدخل أسماء المواقع');
    const fare = price.trim() ? Number(price) : estimate;
    if (!Number.isFinite(fare) || fare<=0) throw Error('أدخل سعراً صحيحاً');
    const contact = forSomeone ? recipientPhone.trim() : null;
    if (forSomeone && !/^\+249\d{9}$/.test(contact)) throw Error('أدخل رقم التواصل بصيغة +249XXXXXXXXX');
    const cargo = vehicle==='cargo_tuktuk';
    if (cargo && !cargoDescription.trim()) throw Error('اكتب نوع الحمولة وحجمها');
    const values = {
      passenger_id:userId, pickup:pickup.trim(), destination:dest.trim(), vehicle_kind:vehicle,
      proposed_fare:fare, pickup_lat:pickupPoint[1], pickup_lng:pickupPoint[0],
      destination_lat:destPoint[1], destination_lng:destPoint[0], distance_km:km,
      pickup_note:pickupNote.trim() || null, recipient_phone:contact,
      cargo_description:cargo ? cargoDescription.trim() : null
    };
    const photo = cargo ? cargoPhoto : null;
    const key = JSON.stringify([values,photo?.uri]);
    if (submittedDraft.current?.key !== key)
      submittedDraft.current={key,id:Crypto.randomUUID(),photoUploaded:false};
    const draft = submittedDraft.current;
    const photoPath = photo ? userId+'/'+draft.id+'.jpg' : null;
    if (photo && !draft.photoUploaded) {
      const bytes = Uint8Array.from(atob(photo.base64),char=>char.charCodeAt(0));
      const {error} = await db.storage.from('ride-cargo').upload(photoPath,bytes.buffer,{contentType:'image/jpeg'});
      if (error && String(error.statusCode)!=='409') throw error;
      draft.photoUploaded=true;
    }

    const {error} = await db.from('rides').insert({...values,id:draft.id,cargo_photo_path:photoPath});
    if (error) {
      if (error.code!=='23505') throw error;
      const existing = check(await db.from('rides').select('id').eq('id',draft.id).maybeSingle());
      if (!existing) throw error;
    }
    clearRideDraft();
    D('trips');
  }

  async function chooseDriverAvatar(){
    const result=await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],allowsEditing:true,aspect:[1,1],quality:0.82});
    if(result.canceled || !result.assets?.[0]) return;
    const asset=result.assets[0];
    const mime=['image/jpeg','image/png','image/webp'].includes(asset.mimeType)?asset.mimeType:'image/jpeg';
    const response=await fetch(asset.uri); const bytes=await response.arrayBuffer();
    if(bytes.byteLength>3*1024*1024) throw Error('حجم الصورة يجب ألا يتجاوز 3 ميجابايت');
    const path=`${session.user.id}/avatar`;
    const {error:uploadError}=await db.storage.from('driver-avatars').upload(path,bytes,{contentType:mime,upsert:true,cacheControl:'3600'});
    if(uploadError) throw uploadError;
    const {data:urlData}=db.storage.from('driver-avatars').getPublicUrl(path);
    const updated=check(await db.from('profiles').update({avatar_url:urlData.publicUrl}).eq('id',session.user.id).select().single());
    P(v=>({...v,...updated})); SN('تم رفع صورة الكابتن وحفظها بنجاح');
  }

  return (
    <SafeAreaView style={s.safe}>
      <StatusBar barStyle="dark-content"/>

      <ScrollView
        contentContainerStyle={s.page}
        keyboardShouldPersistTaps="handled">

        <View style={s.header}>
          <View>
            <Text style={s.brand}>أركب | ARKAB</Text>
            <Text style={s.muted}>
              المناقل • مشوارك بقى أسهل
            </Text>
          </View>

          <Image
            source={require('./assets/logo.png')}
            style={s.logo}/>
        </View>

        {!!err && <Text style={s.error}>{err}</Text>}
        {!!notice && <Text style={s.success}>{notice}</Text>}

        {(busy||loading) &&
          <ActivityIndicator color={G}/>}

        {!loading && !session ? (
          <View style={s.card}>
            <Text style={s.title}>
              {mode==='register'?'إنشاء حساب':
              mode==='verify'?'تأكيد البريد':'أهلاً بيك'}
            </Text>

            <Field label="البريد الإلكتروني"
              value={email} onChangeText={SE}
              keyboardType="email-address"/>

            {mode==='verify' ? (
              <Field label="رمز التحقق"
                value={otp} onChangeText={O}
                keyboardType="number-pad"/>
            ):(
              <Field label="كلمة المرور"
                value={password} onChangeText={SW}
                secure/>
            )}

            <Button disabled={busy}
              onPress={()=>run(authenticate)}>
              {mode==='register'?'إنشاء حساب':
              mode==='verify'?'تأكيد الرمز':'دخول'}
            </Button>

            {mode==='verify' ? (
              <Button secondary disabled={busy}
                onPress={()=>run(async()=>{
                  check(await db.auth.resend({
                    type:'signup',
                    email:email.trim().toLowerCase()
                  }));
                  SN('تم طلب رمز جديد');
                })}>
                إعادة إرسال الرمز
              </Button>
            ):(
              <Button secondary disabled={busy}
                onPress={()=>SM(mode==='login'
                  ?'register':'login')}>
                {mode==='login'?'إنشاء حساب':'لدي حساب'}
              </Button>
            )}

            {mode==='verify' &&
              <Button secondary onPress={()=>SM('login')}>
                العودة للدخول
              </Button>}
          </View>

        ):!loading && session && !profile ? (

          <View style={s.card}>
            <Text style={s.title}>أكمل حسابك</Text>

            <Field label="الاسم الكامل"
              value={name} onChangeText={N}/>

            <Field label="رقم هاتف التواصل"
              value={phone} onChangeText={F}
              keyboardType="phone-pad"/>

            <Text style={s.body}>
              رقم التواصل غير موثق عبر SMS.
            </Text>

            <View style={s.row}>
              <Button secondary={role!=='passenger'}
                onPress={()=>R('passenger')}>راكب</Button>
              <Button secondary={role!=='driver'}
                onPress={()=>R('driver')}>كابتن</Button>
            </View>

            <Button disabled={busy}
              onPress={()=>act(async()=>{
                if(!name.trim())
                  throw Error('أدخل اسمك');

                if(!/^\+249\d{9}$/.test(phone.trim()))
                  throw Error('أدخل رقم هاتف صحيحاً');

                check(await db.auth.updateUser({
                  data:{contact_phone:phone.trim()}
                }));

                check(await db.from('profiles').insert({
                  id:session.user.id,
                  full_name:name.trim(),
                  contact_phone:phone.trim(),
                  role
                }));
              })}>حفظ الحساب</Button>
          </View>

        ):session && profile ? (
          <>
            <View style={s.hero}>
              <Text style={s.heroEyebrow}>
                {profile.role==='driver'?'مساحة الكابتن':'مساحة الراكب'}
              </Text>
              <Text style={s.heroTitle}>
                أهلاً {profile.full_name||'بيك'}
              </Text>
              <Text style={s.heroDescription}>
                {profile.role==='driver'
                  ? !driver?.approved ? 'ملفك بانتظار اعتماد الإدارة'
                    : driver.online ? 'أنت متاح لاستقبال طلبات جديدة'
                    : 'حسابك جاهز، فعّل استقبال الطلبات عندما تكون مستعداً'
                  : 'حدد نقطة انطلاقك ووجهتك، وتابع عروض الكباتن من مكان واحد'}
              </Text>
            </View>

            <View style={[s.row,{flexWrap:'wrap'}]}>
              <Button secondary={tab!=='home'} selected={tab==='home'}
                onPress={()=>D('home')}>الرئيسية</Button>

              <Button secondary={tab!=='trips'} selected={tab==='trips'}
                onPress={()=>{D('trips');refresh();}}>
                الرحلات
              </Button>

              <Button secondary={tab!=='notifications'} selected={tab==='notifications'}
                onPress={()=>{D('notifications');refresh();}}>الإشعارات</Button>
              <Button secondary disabled={busy}
                onPress={()=>run(async()=>{
                  await stopSharing();
                  if (driver?.approved && driver?.online) {
                    await db.from('drivers').update({online:false}).eq('id',userId);
                  }
                  await push.unregister().catch(()=>{});
                  check(await db.auth.signOut());
                })}>خروج</Button>
            </View>

            {tab==='notifications' && (
              <View style={s.card}>
                <Text style={s.title}>إشعارات الرحلات</Text>
                {!push.enabled && <Button secondary disabled={busy} onPress={()=>run(async()=>{
                  try {
                    const enabled=await push.enable();
                    if (!enabled) { SN('اسمح بإشعارات أركب من إعدادات الهاتف'); return; }
                    SN('تم تفعيل إشعارات الرحلات');
                  } catch {
                    E('تعذر تفعيل إشعارات الهاتف. يمكنك متابعة الإشعارات من هذه الشاشة.');
                  }
                })}>تفعيل الإشعارات على الهاتف</Button>}
                {!notifications.length && <Text style={s.body}>لا توجد إشعارات حالياً</Text>}
                {notifications.map(item=>(
                  <TouchableOpacity key={item.id} style={s.tripSummary} disabled={!item.ride_id}
                    accessibilityRole="button"
                    accessibilityLabel={'إشعار: '+item.title}
                    accessibilityState={{disabled:!item.ride_id}}
                    onPress={()=>openRide(item.ride_id)}>
                    <Text style={s.label}>{item.title}</Text>
                    <Text style={s.body}>{item.body}</Text>
                    <Text style={s.body}>{new Date(item.created_at).toLocaleString()}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {activeRide && tab!=='notifications' && (
              <View style={s.card}>
                <Text style={s.title}>متابعة الرحلة</Text>

                <Text style={s.body}>
                  {states[activeRide.status]}
                </Text>
                <View style={s.tripSummary}>
                  <Text style={s.body}>📍 الانطلاق: {activeRide.pickup}</Text>
                  <Text style={s.body}>🏁 الوجهة: {activeRide.destination}</Text>
                  {!!activeRide.pickup_note && <Text style={s.body}>مكان الالتقاء: {activeRide.pickup_note}</Text>}
                  {!!activeRide.cargo_description && <Text style={s.body}>الحمولة: {activeRide.cargo_description}</Text>}
                  {profile.role==='driver' && !!activeRide.recipient_phone && activeStates.includes(activeRide.status) && (
                    <Button secondary onPress={()=>run(()=>Linking.openURL('tel:'+activeRide.recipient_phone))}>
                      اتصال بالشخص المنتظر
                    </Button>
                  )}
                  <Text style={s.body}>🛺 نوع المركبة: {activeRide.vehicle_kind==='rickshaw'?'ركشة':'تكتك نقل'}</Text>
                  <Text style={s.body}>📏 المسافة: {Number(activeRide.distance_km||0).toFixed(1)} كم تقريباً</Text>
                  <Text style={s.body}>⏱ الزمن المتوقع: {Math.max(3,Math.ceil(Number(activeRide.distance_km||0)*3))} دقيقة تقريباً (تقديري)</Text>
                  <Text style={s.fare}>💰 الأجرة: {activeRide.agreed_fare??activeRide.proposed_fare} ج.س</Text>
                </View>
                {profile.role==='passenger' && activeDriver && (
                  <View style={s.driverCard}>
                    {activeDriver.avatar_url ? <Image source={{uri:activeDriver.avatar_url}} style={s.driverAvatar}/> : <View style={s.driverAvatarFallback}><Text style={s.driverInitial}>{(activeDriver.full_name||'ك').slice(0,1)}</Text></View>}
                    <View style={{flex:1,gap:4}}>
                      <Text style={s.title}>{activeDriver.full_name||'الكابتن'}</Text>
                      <Text style={s.body}>{activeRide.vehicle_kind==='rickshaw'?'ركشة':'تكتك نقل'} • {activeVehicle?.plate||'بيانات المركبة غير متاحة'}</Text>
                      <Text style={s.body}>{activeDriver.contact_phone||'رقم الهاتف غير مسجل'}</Text>
                    </View>
                    {!!activeDriver.contact_phone && <Button onPress={()=>Linking.openURL('tel:'+activeDriver.contact_phone)}>اتصال</Button>}
                  </View>
                )}

                <RideMap
                  key={activeRide.id}
                  pickup={activeRide.pickup_lng!=null &&
                    activeRide.pickup_lat!=null ?
                    [activeRide.pickup_lng,activeRide.pickup_lat]:null}
                  destination={activeRide.destination_lng!=null &&
                    activeRide.destination_lat!=null ?
                    [activeRide.destination_lng,activeRide.destination_lat]:null}
                  driver={driverPoint}
                />

                <View style={s.locationStatusCard}>
                  <View style={[s.locationStatusDot,
                    locationState==='live'&&s.locationLive,
                    locationState==='stale'&&s.locationStale,
                    locationState==='error'&&s.locationError]}/>
                  <View style={{flex:1,gap:3}}>
                    <Text style={s.locationStatusTitle}>
                      {locationState==='live'?'موقع الكابتن مباشر':
                        locationState==='stale'?'آخر موقع معروف قديم':
                        locationState==='error'?'تعذر تحديث موقع الكابتن':
                        'بانتظار أول تحديث للموقع'}
                    </Text>
                    <Text style={s.locationStatusText}>
                      {locationState==='live'
                        ? 'آخر تحديث '+new Date(locationTime).toLocaleTimeString()
                        : locationState==='stale' && locationTime
                          ? 'آخر إشارة وصلت '+new Date(locationTime).toLocaleTimeString()+' — لا نعرضها كموقع مباشر'
                          : locationState==='error'
                            ? 'تحقق من اتصال الإنترنت وحاول تحديث الرحلة'
                            : 'سيظهر موقع الكابتن هنا عند بدء مشاركة الموقع'}
                    </Text>
                  </View>
                  {locationState==='live'&&<Text style={s.locationLiveLabel}>مباشر</Text>}
                </View>

                {profile.role==='driver' &&
                 activeRide.driver_id===session.user.id && (
                  <>
                    <Text style={s.body}>
                      سيظهر موقعك للراكب أثناء الرحلة، حتى عند تصغير التطبيق أو إطفاء الشاشة. سيظهر إشعار دائم أثناء المشاركة.
                    </Text>

                    <Button disabled={busy}
                      onPress={()=>run(sharing
                        ?stopSharing:startSharing)}>
                      {sharing?
                        'إيقاف مشاركة الموقع':
                        'مشاركة موقعي مع الراكب'}
                    </Button>
                  </>
                )}
                {profile.role==='passenger' && ['requested','accepted','arrived'].includes(activeRide.status) && (
                  <Button secondary disabled={busy} onPress={()=>act(()=>rpc('advance_ride',{p_ride:activeRide.id,p_status:'cancelled'}))}>إلغاء الرحلة</Button>
                )}
              </View>
            )}

            {profile.role==='passenger' &&
             tab==='home' && !activeRide && (
              <View style={s.card}>
                <Text style={s.title}>احجز مشوارك</Text>
                {!!savedRides.length && (
                  <View style={s.tripSummary}>
                    <Text style={s.label}>المشاوير المحفوظة</Text>
                    {savedRides.map(ride=>(
                      <Button key={ride.id} secondary disabled={busy} onPress={()=>repeatRide(ride)}>
                        {ride.pickup} ← {ride.destination}
                      </Button>
                    ))}
                  </View>
                )}
                {nearby.status!=='idle' && (
                  <View style={s.tripSummary}>
                    <Text style={s.label}>المركبات المتاحة حول الانطلاق</Text>
                    <Text style={s.body}>{nearby.status==='ready'
                      ? '🛺 '+nearbyCount('rickshaw')+' ركشة • 📦 '+nearbyCount('cargo_tuktuk')+' تكتك شحن'
                      : nearby.status==='loading' ? 'جاري تحديث المركبات القريبة…' : 'تعذر تحميل المركبات القريبة'}</Text>
                  </View>
                )}

                <View style={s.row}>
                  <Button secondary={selectPoint!=='pickup'} selected={selectPoint==='pickup'}
                    onPress={()=>SEL('pickup')}>
                    الانطلاق
                  </Button>

                  <Button secondary={selectPoint!=='dest'} selected={selectPoint==='dest'}
                    onPress={()=>SEL('dest')}>
                    الوجهة
                  </Button>
                </View>

                <RideMap key={mapKey}
                  nearby={nearby.rows}
                  nearbyAnchor={nearbyAnchor}
                  pickup={pickupPoint}
                  destination={destPoint}
                  onSelect={p=>{
                    if(selectPoint==='pickup'){
                      AP(p);
                      A('نقطة انطلاق مختارة');
                      SEL('dest');
                    }else{
                      BP(p);
                      B('وجهة مختارة');
                    }
                  }}/>

                <Button secondary disabled={busy}
                  onPress={()=>run(async()=>{
                    const point=await getGPS();
                    AP(point);
                    setNearbyAnchor(point);
                    A('موقعي الحالي');
                    SEL('dest');
                    MK(v=>v+1);
                  })}>
                  📍 استخدام موقعي الحالي
                </Button>

                <View style={s.routeFields}>
                  <View style={s.routeField}>
                    <View style={s.routeMarker}><Text style={s.routeMarkerText}>1</Text></View>
                    <View style={{flex:1}}>
                      <Field label="مكان الانطلاق"
                        value={pickup} onChangeText={A}
                        placeholder="حدد مكان انطلاقك"/>
                    </View>
                  </View>
                  <View style={s.routeSwapRow}>
                    <View style={s.routeConnector}/>
                    <Button secondary disabled={!pickupPoint||!destPoint}
                      accessibilityLabel="تبديل مكان الانطلاق والوجهة"
                      onPress={swapRoute}>⇅ تبديل الاتجاه</Button>
                  </View>
                  <View style={s.routeField}>
                    <View style={[s.routeMarker,s.destinationMarker]}><Text style={s.routeMarkerText}>2</Text></View>
                    <View style={{flex:1}}>
                      <Field label="الوجهة"
                        value={dest} onChangeText={B}
                        placeholder="إلى أين تريد الذهاب؟"/>
                    </View>
                  </View>
                </View>
                <Field label="وصف مكان الالتقاء (اختياري)"
                  placeholder="مثلاً: بوابة السوق الغربية"
                  value={pickupNote} onChangeText={setPickupNote} maxLength={240}/>

                <Button secondary={!forSomeone} onPress={()=>setForSomeone(value=>!value)}>
                  {forSomeone?'الطلب لشخص آخر ✓':'اطلب لزول تاني'}
                </Button>
                {forSomeone && <Field label="رقم هاتف الشخص المنتظر" value={recipientPhone}
                  onChangeText={setRecipientPhone} keyboardType="phone-pad" maxLength={13}/>}

                {!!pickupPoint && !!destPoint &&
                  <Text style={s.fare}>
                    المسافة التقريبية: {km.toFixed(2)} كم
                  </Text>}

                <Text style={s.body}>
                  المسافة تقديرية بخط مستقيم،
                  وليست مسافة الطريق الفعلية.
                </Text>

                <View style={s.row}>
                  <Button secondary={vehicle!=='rickshaw'} selected={vehicle==='rickshaw'}
                    onPress={()=>V('rickshaw')}>
                    🛺 ركشة
                  </Button>

                  <Button secondary={vehicle!=='cargo_tuktuk'} selected={vehicle==='cargo_tuktuk'}
                    onPress={()=>V('cargo_tuktuk')}>
                    تكتك نقل
                  </Button>
                </View>

                {vehicle==='cargo_tuktuk' && (
                  <View style={s.tripSummary}>
                    <Field label="نوع الحمولة وحجمها" placeholder="مثلاً: 3 كراتين متوسطة"
                      value={cargoDescription} onChangeText={setCargoDescription} maxLength={180}/>
                    <Button secondary disabled={busy} onPress={()=>run(chooseCargoPhoto)}>
                      {cargoPhoto?'تغيير صورة الحمولة':'إضافة صورة للحمولة (اختياري)'}
                    </Button>
                    {cargoPhoto && <>
                      <Image source={{uri:cargoPhoto.uri}} style={s.cargoPhoto}/>
                      <Button secondary disabled={busy} onPress={()=>setCargoPhoto(null)}>إزالة الصورة</Button>
                    </>}
                  </View>
                )}

                {estimate!==null && <Text style={s.fare}>الأجرة التقديرية: {estimate} ج.س</Text>}
                {estimate===null && pickupPoint && destPoint &&
                  <Text style={s.body}>التقدير التلقائي غير متاح لهذه المركبة. أدخل أجرة مقترحة.</Text>}
                <Field label="الأجرة المقترحة بالجنيه" value={price} onChangeText={Q}
                  placeholder={estimate===null?undefined:String(estimate)} keyboardType="numeric"/>

                <Button disabled={busy} onPress={()=>act(requestRide)}>
                  اطلب مشوارك
                </Button>
              </View>
            )}

            {profile.role==='driver' && tab==='home' && (
              <View style={s.card}>
                <Text style={s.title}>حساب الكابتن</Text>

                {!driver ? (
                  <Button disabled={busy}
                    onPress={()=>act(()=>db.from('drivers')
                      .insert({id:session.user.id})
                      .then(check))}>
                    تسجيل حساب الكابتن
                  </Button>
                ):(
                  <>
                    <Text style={s.body}>
                      {driver.approved?'حساب معتمد':
                        'بانتظار اعتماد الإدارة'}
                    </Text>
                    <Field label="رقم هاتف الكابتن" value={driverPhone} onChangeText={SDriverPhone} keyboardType="phone-pad"/>
                    {profile.avatar_url ? <Image source={{uri:profile.avatar_url}} style={s.avatarPreview}/> : <View style={s.avatarEmpty}><Text style={s.body}>لم تُرفع صورة للكابتن بعد</Text></View>}
                    <Button secondary disabled={busy} onPress={()=>run(chooseDriverAvatar)}>اختيار صورة من معرض الهاتف ورفعها</Button>
                    <Button disabled={busy} onPress={()=>act(async()=>{
                      if(driverPhone.trim() && !/^\+249\d{9}$/.test(driverPhone.trim())) throw Error('أدخل رقم هاتف بصيغة +249XXXXXXXXX');
                      const updated=check(await db.from('profiles').update({contact_phone:driverPhone.trim()||null}).eq('id',session.user.id).select().single());
                      P(v=>({...v,...updated})); SN('تم تحديث رقم التواصل');
                    })}>حفظ رقم الهاتف</Button>

                    {driver.approved &&
                      <Button disabled={busy}
                        onPress={()=>act(async()=>{
                          if (!driver.online) {
                            const point=await getGPS();
                            check(await db.from('driver_locations').upsert({
                              driver_id:userId,latitude:point[1],longitude:point[0],updated_at:new Date().toISOString()
                            }));
                          }
                          check(await db.from('drivers').update({online:!driver.online}).eq('id',userId));
                        })}>
                        {driver.online?'إيقاف استقبال الطلبات':
                         'استقبال الطلبات'}
                      </Button>}

                    <Field label="رقم اللوحة"
                      value={plate} onChangeText={SP}/>

                    <View style={s.row}>
                      <Button secondary={vehicle!=='rickshaw'}
                        onPress={()=>V('rickshaw')}>ركشة</Button>

                      <Button secondary={vehicle!=='cargo_tuktuk'}
                        onPress={()=>V('cargo_tuktuk')}>
                        تكتك نقل
                      </Button>
                    </View>

                    <Button disabled={busy||!plate.trim()}
                      onPress={()=>act(async()=>{
                        check(await db.from('vehicles').insert({
                          driver_id:session.user.id,
                          kind:vehicle,
                          plate:plate.trim()
                        }));

                        SP('');
                      })}>تسجيل المركبة</Button>

                    {vehicles.map(v=>
                      <Text key={v.id} style={s.body}>
                        {v.plate} • {v.approved?
                        'معتمدة':'بانتظار الاعتماد'}
                      </Text>
                    )}
                  </>
                )}
              </View>
            )}

            {tab!=='notifications' && <>
            <Text style={s.title}>الرحلات</Text>

            {!trips.length &&
              <Text style={s.body}>لا توجد رحلات حالياً</Text>}

            {orderedTrips.map(t=>(
              <View key={t.id} style={s.card}>
                <Text style={s.label}>
                  {states[t.status]}
                </Text>

                <Text style={s.title}>
                  {t.pickup} ← {t.destination}
                </Text>

                <Text style={s.fare}>
                  {t.agreed_fare??t.proposed_fare} ج.س
                </Text>
                {!!t.pickup_note && <Text style={s.body}>مكان الالتقاء: {t.pickup_note}</Text>}
                {!!t.cargo_description && <Text style={s.body}>الحمولة: {t.cargo_description}</Text>}
                {!!t.cargo_photo_path && (
                  openedPhoto?.rideId===t.id ? (
                    <Image source={{uri:openedPhoto.url}} style={s.cargoPhoto}
                      onError={()=>setOpenedPhoto(current=>current?.rideId===t.id?null:current)}/>
                  ) : <Button secondary disabled={busy} onPress={()=>run(()=>viewCargoPhoto(t))}>عرض صورة الحمولة</Button>
                )}
                {profile.role==='passenger' && ['completed','cancelled'].includes(t.status) && (
                  <View style={s.row}>
                    <Button secondary disabled={busy||!!activeRide} onPress={()=>repeatRide(t)}>إعادة الطلب</Button>
                    <Button secondary disabled={busy} onPress={()=>act(async()=>{
                      if (savedRides.some(ride=>ride.id===t.id)) {
                        check(await db.from('saved_rides').delete().eq('user_id',userId).eq('ride_id',t.id));
                      } else {
                        check(await db.from('saved_rides').insert({ride_id:t.id}));
                      }
                    })}>{savedRides.some(ride=>ride.id===t.id)?'إزالة من المحفوظات':'حفظ المشوار'}</Button>
                  </View>
                )}
                {profile.role==='passenger' && t.status==='completed' && !ratedRides.includes(t.id) && (
                  <View style={s.rateBox}>
                    <Text style={s.label}>قيّم تجربتك مع الكابتن</Text>
                    <View style={s.row}>
                      {[1,2,3,4,5].map(n=><TouchableOpacity key={n} onPress={()=>RD(v=>({...v,[t.id]:n}))}
                        accessibilityRole="button"
                        accessibilityLabel={'تقييم '+n+' من 5'}
                        accessibilityState={{selected:(ratingDraft[t.id]||0)===n}}>
                        <Text style={{fontSize:30,color:(ratingDraft[t.id]||0)>=n?theme.colors.accent:theme.colors.disabled}}>★</Text>
                      </TouchableOpacity>)}
                    </View>
                    <Button disabled={busy||!ratingDraft[t.id]} onPress={()=>act(async()=>{check(await db.from('ratings').insert({ride_id:t.id,passenger_id:session.user.id,score:ratingDraft[t.id]}));RR(v=>[...v,t.id]);})}>إرسال التقييم</Button>
                  </View>
                )}
                {profile.role==='passenger' && t.status==='completed' && ratedRides.includes(t.id) && <Text style={s.success}>شكراً لتقييمك لهذه الرحلة</Text>}

                {profile.role==='driver' &&
                 driver?.approved &&
                 t.status==='requested' && (
                  <>
                    {offers.some(o=>o.ride_id===t.id && o.driver_id===userId) && (
                      <View style={s.ownOfferNotice}>
                        <Text style={s.label}>أرسلت عرضاً لهذا المشوار</Text>
                        <Text style={s.body}>
                          عرضك الحالي: {Number(offers.find(o=>o.ride_id===t.id && o.driver_id===userId).fare).toLocaleString('ar')} ج.س
                        </Text>
                        <Text style={s.offerHint}>يمكنك تعديل السعر وإرسال تحديث قبل قبول أحد العروض</Text>
                      </View>
                    )}
                    <Field label="عرضك بالجنيه"
                      value={bid[t.id]??(offers.find(o=>o.ride_id===t.id && o.driver_id===userId)?.fare!=null
                        ? String(offers.find(o=>o.ride_id===t.id && o.driver_id===userId).fare) : '')}
                      onChangeText={v=>J(prev=>({
                        ...prev,[t.id]:v
                      }))}
                      keyboardType="numeric"/>

                    <Button disabled={busy}
                      onPress={()=>act(async()=>{
                        const fare=Number(
                          bid[t.id]??offers.find(o=>o.ride_id===t.id && o.driver_id===userId)?.fare??t.proposed_fare
                        );

                        if(!Number.isFinite(fare)||fare<=0)
                          throw Error('السعر غير صحيح');

                        await rpc('submit_offer',{
                          p_ride:t.id,p_fare:fare
                        });
                      })}>
                      {offers.some(o=>o.ride_id===t.id && o.driver_id===userId)
                        ? 'تحديث العرض' : 'إرسال العرض'}
                    </Button>
                  </>
                )}

                {profile.role==='passenger' && t.status==='requested' && (
                  <View style={s.offersPanel}>
                    <View style={s.offersHeading}>
                      <View>
                        <Text style={s.label}>عروض الكباتن</Text>
                        <Text style={s.offerHint}>قارن الأسعار واختر العرض المناسب</Text>
                      </View>
                      <View style={s.offerCount}>
                        <Text style={s.offerCountText}>{offers.filter(o=>o.ride_id===t.id).length}</Text>
                      </View>
                    </View>
                    {!offers.some(o=>o.ride_id===t.id) ? (
                      <Text style={s.body}>طلبك وصل للكباتن القريبين. ستظهر العروض هنا عند وصولها.</Text>
                    ) : offers.filter(o=>o.ride_id===t.id)
                      .slice()
                      .sort((a,b)=>Number(a.fare)-Number(b.fare))
                      .map((o,index)=>(
                        <View key={o.id} style={s.offerCard}>
                          <View style={s.offerTopline}>
                            <Text style={s.offerRank}>{index===0?'أقل عرض':'عرض الكابتن '+(index+1)}</Text>
                            <Text style={s.offerPrice}>{Number(o.fare).toLocaleString('ar')} ج.س</Text>
                          </View>
                          <Text style={s.offerHint}>
                            {Number(o.fare)<Number(t.proposed_fare)
                              ? 'أقل من أجرتك المقترحة بـ '+(Number(t.proposed_fare)-Number(o.fare)).toLocaleString('ar')+' ج.س'
                              : Number(o.fare)>Number(t.proposed_fare)
                                ? 'أعلى من أجرتك المقترحة بـ '+(Number(o.fare)-Number(t.proposed_fare)).toLocaleString('ar')+' ج.س'
                                : 'مطابق للأجرة المقترحة'}
                          </Text>
                          <Button disabled={busy}
                            accessibilityLabel={'قبول عرض بقيمة '+o.fare+' جنيه سوداني'}
                            onPress={()=>act(()=>rpc('accept_offer',{
                              p_offer:o.id,
                              p_expected_fare:o.fare
                            }))}>قبول العرض</Button>
                        </View>
                      ))}
                  </View>
                )}

                {profile.role==='driver' &&
                 t.driver_id===session.user.id &&
                 activeStates.includes(t.status) && (
                  <Button disabled={busy}
                    onPress={()=>act(async()=>{
                      if(t.status==='in_progress')
                        await stopSharing();

                      await rpc('advance_ride',{
                        p_ride:t.id,
                        p_status:{
                          accepted:'arrived',
                          arrived:'in_progress',
                          in_progress:'completed'
                        }[t.status]
                      });
                    })}>
                    {t.status==='accepted'?'وصلت للموقع':
                     t.status==='arrived'?'بدء الرحلة':
                     'إنهاء الرحلة'}
                  </Button>
                )}

                {profile.role==='passenger' &&
                 t.status==='requested' && (
                  <Button secondary disabled={busy}
                    onPress={()=>act(()=>rpc('advance_ride',{
                      p_ride:t.id,
                      p_status:'cancelled'
                    }))}>إلغاء الطلب</Button>
                )}
              </View>
            ))}
            </>}
          </>
        ):null}

        <Text style={s.footer}>ARKAB • v0.6</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App(){
  return (
    <SafeAreaProvider>
      <Main/>
    </SafeAreaProvider>
  );
}

const s=StyleSheet.create({
  cargoPhoto:{width:'100%',height:160,borderRadius:12,resizeMode:'contain'},
  safe:{
    flex:1,
    backgroundColor:theme.colors.canvas
  },
  page:{
    padding:theme.layout.screenPadding,
    gap:theme.layout.sectionGap,
    paddingBottom:theme.spacing['4xl']
  },
  header:{
    flexDirection:'row',
    justifyContent:'space-between',
    alignItems:'center',
    backgroundColor:G,
    padding:theme.spacing.lg,
    borderRadius:theme.radius.xl,
    borderWidth:1,
    borderColor:theme.colors.brandDeep
  },
  logo:{
    width:74,
    height:74,
    borderRadius:theme.radius.md,
    resizeMode:'contain',
    backgroundColor:theme.colors.white
  },
  brand:{
    color:theme.colors.white,
    fontSize:25,
    fontWeight:'900'
  },
  muted:{
    color:theme.colors.brandSoftText,
    textAlign:'right'
  },
  card:{
    backgroundColor:theme.colors.white,
    padding:theme.spacing.lg,
    gap:theme.spacing.md,
    borderRadius:theme.radius.xl,
    borderWidth:1,
    borderColor:theme.colors.border,
    boxShadow:'0 3px 14px rgba(16,42,30,0.055)'
  },
  hero:{
    backgroundColor:G,
    padding:theme.spacing['2xl'],
    borderRadius:theme.radius.xl,
    gap:theme.spacing.sm,
    boxShadow:'0 8px 22px rgba(6,67,45,0.16)'
  },
  heroEyebrow:{
    color:theme.colors.brandSoftText,
    fontSize:12,
    fontWeight:'700',
    textAlign:'right',
    letterSpacing:0.3
  },
  heroTitle:{
    color:Y,
    fontSize:27,
    fontWeight:'800',
    textAlign:'right'
  },
  heroDescription:{
    color:theme.colors.white,
    fontSize:14,
    lineHeight:22,
    textAlign:'right',
    opacity:0.9
  },
  title:{
    color:G,
    fontSize:22,
    fontWeight:'bold',
    textAlign:'right'
  },
  label:{
    color:G,
    fontSize:15,
    fontWeight:'600',
    textAlign:'right'
  },
  body:{
    color:theme.colors.text,
    fontSize:15,
    textAlign:'right',
    lineHeight:23
  },
  input:{
    backgroundColor:theme.colors.surface,
    borderRadius:theme.radius.md,
    padding:theme.spacing.md,
    minHeight:theme.layout.controlHeight,
    textAlign:'right',
    color:theme.colors.ink,
    fontSize:16,
    borderWidth:1,
    borderColor:theme.colors.border
  },
  button:{
    backgroundColor:Y,
    paddingHorizontal:theme.spacing.lg,
    paddingVertical:theme.spacing.md,
    minHeight:theme.layout.controlHeight,
    borderRadius:theme.radius.md,
    alignItems:'center',
    justifyContent:'center',
    flexGrow:1,
    borderWidth:1,
    borderColor:Y
  },
  secondary:{
    backgroundColor:theme.colors.surface,
    borderColor:theme.colors.border
  },
  buttonSelected:{
    borderColor:G,
    backgroundColor:theme.colors.brandTint
  },
  buttonDisabled:{
    opacity:0.48
  },
  buttonPressed:{
    opacity:0.78,
    transform:[{scale:0.985}]
  },
  buttonText:{
    color:G,
    fontWeight:'700',
    fontSize:15,
    textAlign:'center'
  },
  secondaryText:{
    color:theme.colors.brand
  },
  row:{
    flexDirection:'row-reverse',
    flexWrap:'wrap',
    gap:theme.spacing.sm
  },
  mapBox:{
    borderRadius:theme.radius.lg,
    overflow:'hidden',
    borderWidth:1,
    borderColor:theme.colors.border
  },
  map:{
    width:'100%',
    height:320
  },
  attribution:{
    color:theme.colors.textMuted,
    fontSize:10,
    padding:5,
    backgroundColor:theme.colors.white
  },
  pin:{
    width:34,
    height:34,
    borderRadius:17,
    alignItems:'center',
    justifyContent:'center',
    borderWidth:2,
    borderColor:theme.colors.white
  },
  fare:{
    fontSize:21,
    color:G,
    fontWeight:'bold',
    textAlign:'right'
  },
  tripSummary:{backgroundColor:theme.colors.surfaceMuted,padding:theme.spacing.md,borderRadius:theme.radius.lg,gap:theme.spacing.sm},
  driverCard:{flexDirection:'row-reverse',alignItems:'center',gap:theme.spacing.md,backgroundColor:theme.colors.canvas,padding:theme.spacing.md,borderRadius:theme.radius.lg},
  driverAvatar:{width:58,height:58,borderRadius:29},
  avatarPreview:{width:112,height:112,borderRadius:56,alignSelf:'center',borderWidth:3,borderColor:Y},
  avatarEmpty:{minHeight:76,alignItems:'center',justifyContent:'center',backgroundColor:theme.colors.surfaceMuted,borderRadius:14},
  driverAvatarFallback:{width:58,height:58,borderRadius:29,backgroundColor:G,alignItems:'center',justifyContent:'center'},
  driverInitial:{color:Y,fontSize:26,fontWeight:'bold'},
  rateBox:{padding:theme.spacing.md,backgroundColor:theme.colors.canvas,borderRadius:theme.radius.lg,gap:theme.spacing.sm},
  locationStatusCard:{flexDirection:'row-reverse',alignItems:'center',gap:theme.spacing.sm,padding:theme.spacing.md,borderRadius:theme.radius.lg,backgroundColor:theme.colors.surfaceMuted,borderWidth:1,borderColor:theme.colors.border},
  locationStatusDot:{width:10,height:10,borderRadius:5,backgroundColor:theme.colors.disabled},
  locationLive:{backgroundColor:theme.colors.success},
  locationStale:{backgroundColor:theme.colors.warning},
  locationError:{backgroundColor:theme.colors.danger},
  locationStatusTitle:{fontSize:14,fontWeight:'800',color:theme.colors.text,textAlign:'right'},
  locationStatusText:{fontSize:12,color:theme.colors.textMuted,lineHeight:18,textAlign:'right'},
  locationLiveLabel:{fontSize:11,fontWeight:'800',color:theme.colors.success},
  routeFields:{gap:theme.spacing.sm},
  routeField:{flexDirection:'row-reverse',alignItems:'center',gap:theme.spacing.sm},
  routeMarker:{width:30,height:30,borderRadius:15,backgroundColor:G,alignItems:'center',justifyContent:'center',marginTop:20},
  destinationMarker:{backgroundColor:theme.colors.destination},
  routeMarkerText:{color:theme.colors.white,fontWeight:'800',fontSize:13},
  routeSwapRow:{flexDirection:'row-reverse',alignItems:'center',gap:theme.spacing.sm,paddingRight:7},
  routeConnector:{width:2,height:20,backgroundColor:theme.colors.border,marginHorizontal:14},
  ownOfferNotice:{gap:theme.spacing.xs,padding:theme.spacing.md,backgroundColor:theme.colors.brandTint,borderRadius:theme.radius.md,borderWidth:1,borderColor:theme.colors.border},
  offersPanel:{gap:theme.spacing.md,padding:theme.spacing.md,backgroundColor:theme.colors.surfaceMuted,borderRadius:theme.radius.lg},
  offersHeading:{flexDirection:'row-reverse',alignItems:'center',justifyContent:'space-between'},
  offerHint:{fontSize:12,color:theme.colors.textMuted,textAlign:'right',lineHeight:18},
  offerCount:{minWidth:30,height:30,paddingHorizontal:8,borderRadius:15,backgroundColor:theme.colors.brandTint,alignItems:'center',justifyContent:'center'},
  offerCountText:{color:G,fontWeight:'800'},
  offerCard:{gap:theme.spacing.sm,padding:theme.spacing.md,backgroundColor:theme.colors.surface,borderWidth:1,borderColor:theme.colors.border,borderRadius:theme.radius.md},
  offerTopline:{flexDirection:'row-reverse',alignItems:'center',justifyContent:'space-between',gap:8},
  offerRank:{fontSize:12,color:theme.colors.textMuted,fontWeight:'700'},
  offerPrice:{fontSize:20,color:G,fontWeight:'800'},
  offer:{
    gap:theme.spacing.sm,
    padding:theme.spacing.md,
    backgroundColor:theme.colors.surfaceMuted,
    borderRadius:theme.radius.md
  },
  error:{
    color:theme.colors.danger,
    backgroundColor:theme.colors.dangerSurface,
    padding:12,
    borderRadius:10,
    textAlign:'right'
  },
  success:{
    color:G,
    backgroundColor:theme.colors.successSurface,
    padding:12,
    borderRadius:10,
    textAlign:'right'
  },
  footer:{
    textAlign:'center',
    color:theme.colors.textMuted,
    fontSize:12
  }
});
