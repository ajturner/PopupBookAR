using System.Collections.Generic;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

/// <summary>
/// Reproducible project configuration and a health check for scenes and prefabs.
/// Run from the menu (PopupBookAR/…) or headless:
///   Unity -batchmode -quit -projectPath . -executeMethod ProjectSetup.ConfigureAndValidate
/// </summary>
public static class ProjectSetup
{
    private static readonly string[] Scenes =
    {
        "Assets/Scenes/ARScene.unity",
        "Assets/Scenes/CommunityDesigner.unity",
        "Assets/Scenes/WorldLens.unity",
    };

    [MenuItem("PopupBookAR/Configure Project")]
    public static void Configure()
    {
        EditorBuildSettings.scenes = Scenes.Select(path => new EditorBuildSettingsScene(path, true)).ToArray();

        PlayerSettings.companyName = "PopupBookAR";
        PlayerSettings.productName = "PopupBookAR";
        PlayerSettings.SetApplicationIdentifier(UnityEditor.Build.NamedBuildTarget.iOS, "com.popupbookar.app");
        PlayerSettings.SetApplicationIdentifier(UnityEditor.Build.NamedBuildTarget.Android, "com.popupbookar.app");

        PlayerSettings.iOS.cameraUsageDescription = "The camera is used to show data and models in augmented reality.";
        PlayerSettings.iOS.locationUsageDescription = "Your location is used to find public data about the places around you.";
        // ARCore requires Android 7.0 (API level 24) or newer.
        PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel29;

        AssetDatabase.SaveAssets();
        Debug.Log("ProjectSetup: configured build scenes and player settings");
    }

    [MenuItem("PopupBookAR/Validate Scenes and Prefabs")]
    public static void Validate()
    {
        var report = new StringBuilder("ProjectSetup validation report\n");
        int problems = 0;

        foreach (string scenePath in Scenes)
        {
            var scene = EditorSceneManager.OpenScene(scenePath, OpenSceneMode.Single);
            problems += Check(scenePath, scene.GetRootGameObjects(), report);
        }

        foreach (string guid in AssetDatabase.FindAssets("t:Prefab", new[] { "Assets/Prefabs" }))
        {
            string path = AssetDatabase.GUIDToAssetPath(guid);
            var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(path);
            problems += Check(path, new[] { prefab }, report);
        }

        report.Append("VALIDATION TOTAL: ").Append(problems).Append(" problem(s)\n");
        Debug.Log(report.ToString());
    }

    public static void ConfigureAndValidate()
    {
        Configure();
        Validate();
    }

    // Counts missing scripts and broken object references under the given roots.
    private static int Check(string label, IEnumerable<GameObject> roots, StringBuilder report)
    {
        var lines = new List<string>();
        foreach (GameObject root in roots)
        {
            if (root == null) continue;
            foreach (Transform t in root.GetComponentsInChildren<Transform>(true))
            {
                int missingScripts = GameObjectUtility.GetMonoBehavioursWithMissingScriptCount(t.gameObject);
                if (missingScripts > 0) lines.Add($"  missing script x{missingScripts} on '{PathOf(t)}'");

                foreach (Component component in t.GetComponents<Component>())
                {
                    if (component == null) continue;
                    var property = new SerializedObject(component).GetIterator();
                    while (property.NextVisible(true))
                    {
                        if (property.propertyType == SerializedPropertyType.ObjectReference
                            && property.objectReferenceValue == null
                            && property.objectReferenceEntityIdValue != default)
                        {
                            lines.Add($"  missing reference {component.GetType().Name}.{property.propertyPath} on '{PathOf(t)}'");
                        }
                    }
                }
            }
        }

        report.Append(label).Append(": ").Append(lines.Count == 0 ? "OK" : lines.Count + " problem(s)").Append('\n');
        foreach (string line in lines) report.Append(line).Append('\n');
        return lines.Count;
    }

    private static string PathOf(Transform t)
    {
        return t.parent == null ? t.name : PathOf(t.parent) + "/" + t.name;
    }
}
