import React, {useState} from 'react';
import {Keyboard, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';

const green = '#06432D';

export default function PassengerDestination({
  destination, onChangeDestination, savedRides, trips, passengerId,
  onContinue, onRecentRide, onSavedRide, busy
}) {
  const [showAllSaved, setShowAllSaved] = useState(false);
  const query = destination.trim();
  const saved = savedRides.filter(ride =>
    !query || [ride.pickup, ride.destination].some(label => label?.includes(query))
  );
  const recent = [];
  const seen = new Set();
  for (const ride of trips) {
    const place = ride.destination?.trim();
    if (ride.passenger_id !== passengerId || !place || seen.has(place) || !place.includes(query)) continue;
    recent.push(ride);
    seen.add(place);
    if (recent.length === 4) break;
  }

  function continueBooking() {
    if (busy || !query) return;
    Keyboard.dismiss();
    onContinue();
  }

  function chooseRide(ride, onSelect) {
    Keyboard.dismiss();
    onSelect(ride);
  }

  return (
    <View style={styles.screen}>
      <View style={styles.hero}>
        <Text style={styles.heading} accessibilityRole="header">وين ماشي؟</Text>
        <View style={styles.search}>
          <TextInput accessibilityLabel="اسم الوجهة أو أقرب معلم"
            placeholder="اسم المكان أو أقرب معلم" placeholderTextColor="#50685A"
            value={destination} onChangeText={onChangeDestination}
            editable={!busy} selectTextOnFocus returnKeyType="go" onSubmitEditing={continueBooking}
            style={styles.input}/>
          <TouchableOpacity accessibilityRole="button" disabled={busy || !query}
            accessibilityState={{disabled:busy || !query}} onPress={continueBooking}
            style={[styles.continue, (!query || busy) && styles.disabled]}>
            <Text style={styles.continueText}>متابعة</Text>
          </TouchableOpacity>
        </View>
      </View>

      {saved.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.title} accessibilityRole="header">مشاويرك المحفوظة</Text>
          {(showAllSaved ? saved : saved.slice(0, 3)).map(ride => (
            <TouchableOpacity key={ride.id} accessibilityRole="button" disabled={busy}
              accessibilityLabel={'مراجعة مشوار من ' + ride.pickup + ' إلى ' + ride.destination}
              onPress={() => chooseRide(ride, onSavedRide)} style={styles.saved}>
              <Text style={styles.place}>{ride.destination}</Text>
              <Text style={styles.detail}>من {ride.pickup}</Text>
            </TouchableOpacity>
          ))}
          {saved.length > 3 && (
            <TouchableOpacity accessibilityRole="button" onPress={() => setShowAllSaved(!showAllSaved)} style={styles.more}>
              <Text style={styles.place}>{showAllSaved ? 'عرض أقل' : 'عرض كل المحفوظات'}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {recent.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.title} accessibilityRole="header">آخر الوجهات</Text>
          {recent.map(ride => (
            <TouchableOpacity key={ride.id} accessibilityRole="button" disabled={busy}
              onPress={() => chooseRide(ride, onRecentRide)} style={styles.recent}>
              <Text style={styles.place}>{ride.destination}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {gap:16},
  hero: {backgroundColor:green, borderRadius:20, padding:18, gap:14},
  heading: {color:'#fff', textAlign:'right', fontSize:32, fontWeight:'800'},
  search: {backgroundColor:'#fff', borderRadius:14, direction:'rtl', flexDirection:'row', alignItems:'center', padding:5, gap:4},
  input: {flex:1, minWidth:0, minHeight:48, textAlign:'right', color:green, fontSize:16, paddingHorizontal:8},
  continue: {backgroundColor:'#FFB600', borderRadius:10, paddingHorizontal:14, minHeight:48, justifyContent:'center'},
  continueText: {color:green, fontWeight:'700', fontSize:16},
  disabled: {backgroundColor:'#E8EBE6'},
  section: {backgroundColor:'#fff', borderRadius:18, padding:14, gap:7, borderColor:'#DFE7DF', borderWidth:1},
  title: {color:green, textAlign:'right', fontSize:18, fontWeight:'700'},
  place: {color:green, textAlign:'right', fontSize:16, fontWeight:'600'},
  detail: {color:'#4F6759', textAlign:'right', fontSize:14},
  saved: {backgroundColor:'#EFF5EE', borderRadius:12, gap:2, minHeight:54, paddingVertical:8, paddingHorizontal:12},
  recent: {minHeight:48, justifyContent:'center', borderBottomWidth:StyleSheet.hairlineWidth, borderColor:'#DCE5DC'},
  more: {minHeight:44, justifyContent:'center'}
});
