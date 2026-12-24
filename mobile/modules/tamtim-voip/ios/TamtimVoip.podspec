Pod::Spec.new do |s|
  s.name           = 'TamtimVoip'
  s.version        = '1.0.0'
  s.summary        = 'Tamtim calls with the app closed: Apple PushKit wakes the app, CallKit rings.'
  s.description    = s.summary
  s.author         = 'Tamtim'
  s.homepage       = 'https://tamtim.com'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'JitsiWebRTC'
  s.dependency 'ExpoNotifications'
  s.frameworks     = 'PushKit', 'CallKit', 'AVFoundation', 'UserNotifications'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files   = '**/*.swift'
end
