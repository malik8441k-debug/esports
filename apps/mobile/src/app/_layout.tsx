import { DarkTheme, DefaultTheme, ThemeProvider, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import { AuthProvider } from '@/lib/auth-context';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const scheme = useColorScheme();

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
  }, []);

  return (
    <AuthProvider>
      <ThemeProvider value={scheme === 'light' ? DefaultTheme : DarkTheme}>
        <Stack
          screenOptions={{
            headerBackButtonDisplayMode: 'minimal',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="auth" options={{ title: 'Account & Sign In', presentation: 'modal' }} />
          <Stack.Screen name="games" options={{ title: 'India Games Catalog' }} />
          <Stack.Screen name="tournament/[id]" options={{ title: 'Tournament Arena' }} />
          <Stack.Screen name="host-center" options={{ title: 'Host Center' }} />
          <Stack.Screen name="host-league" options={{ title: 'Host League' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="admin" options={{ title: 'Admin & Moderation' }} />
          <Stack.Screen name="team/[id]" options={{ title: 'Team Roster' }} />
          <Stack.Screen name="guide/[id]" options={{ title: 'Improvement Guide' }} />
          <Stack.Screen name="player/[id]" options={{ title: 'Player Passport' }} />
          <Stack.Screen name="privacy" options={{ title: 'Privacy & Data Controls' }} />
        </Stack>
      </ThemeProvider>
    </AuthProvider>
  );
}
