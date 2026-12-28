using UnityEditor;
using UnityEngine;

static class AvatarMaterial
{
    const string Menu = "AIVTuber/Create lilToon Material from Selection";

    [MenuItem(Menu, true)]
    static bool CanCreate() => Selection.activeObject is Material;

    [MenuItem(Menu)]
    static void Create()
    {
        var source = (Material)Selection.activeObject;
        var shader = Shader.Find("lilToon");
        if (!shader)
        {
            Debug.LogError("Initialize upstream/lilToon and wait for Unity to import the shader.");
            return;
        }

        if (!AssetDatabase.IsValidFolder("Assets/Avatars"))
            AssetDatabase.CreateFolder("Assets", "Avatars");
        var path = AssetDatabase.GenerateUniqueAssetPath("Assets/Avatars/lilToon.mat");
        var material = new Material(shader) { mainTexture = source.mainTexture };
        if (source.HasProperty("_BaseColor")) material.color = source.GetColor("_BaseColor");
        else if (source.HasProperty("_Color")) material.color = source.color;
        AssetDatabase.CreateAsset(material, path);
        Selection.activeObject = material;
    }
}
