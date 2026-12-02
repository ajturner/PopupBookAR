using UnityEngine;
using UnityEngine.UI;

/// <summary>Home menu: choose between the Community Designer and the World Lens.</summary>
public class UIController : PanelUIController
{
    [SerializeField] private Button loadDesignerButton;
    [SerializeField] private Button loadLensButton;

    protected override void Awake()
    {
        base.Awake();
        Bind(loadDesignerButton, () => LoadScene(DesignerScene));
        Bind(loadLensButton, () => LoadScene(LensScene));
    }
}
