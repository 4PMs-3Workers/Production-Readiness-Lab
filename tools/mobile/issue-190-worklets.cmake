# Expo Modules Core includes the Worklets C++ API but currently leaves this
# target-specific compatibility definition out of its Android CMake target.
if(PROJECT_NAME STREQUAL "expo-modules-core")
  if(NOT DEFINED PRL_WORKLETS_STABLE_API_TARGET OR
     NOT PRL_WORKLETS_STABLE_API_TARGET MATCHES "^[0-9]+\\.[0-9]+\\.[0-9]+$")
    message(FATAL_ERROR "A valid Worklets stable API target is required for the Expo Modules Core bridge.")
  endif()

  set_property(GLOBAL PROPERTY PRL_WORKLETS_STABLE_API_TARGET "${PRL_WORKLETS_STABLE_API_TARGET}")

  function(prl_issue_190_add_worklets_api_target)
    if(NOT TARGET expo-modules-worklets)
      message(FATAL_ERROR "Expo Modules Core did not define its expected Worklets bridge target.")
    endif()
    get_property(_worklets_api_target GLOBAL PROPERTY PRL_WORKLETS_STABLE_API_TARGET)
    target_compile_definitions(expo-modules-worklets PRIVATE
      "WORKLETS_STABLE_API_TARGET=\"${_worklets_api_target}\"")
  endfunction()

  cmake_language(DEFER CALL prl_issue_190_add_worklets_api_target)
endif()
